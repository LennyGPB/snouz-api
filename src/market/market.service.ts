import { Injectable } from '@nestjs/common';
import { view } from '../bubbles/bubbles.service.js';
import { Catalog } from '../catalog/catalog.service.js';
import { Clock } from '../common/clock.js';
import { AppError } from '../common/errors.js';
import { page, readCursor } from '../common/schemas.js';
import { Db, isDuplicate } from '../db/db.service.js';
import { dropTradesOn, giveCopy, isListed, lockCopies, lockMe, moveDrops } from '../db/ledger.js';
import type { Player, Rarity } from '../generated/prisma/client.js';
import { Prisma } from '../generated/prisma/client.js';
import { Notices, type Avis } from '../notices/notices.service.js';

export type MarketFilter = 'ALL' | 'COMMON' | 'RARE' | 'TOP';
const RARETES: Record<MarketFilter, Rarity[] | null> = { ALL: null, COMMON: ['COMMON'], RARE: ['RARE'], TOP: ['EPIC', 'LEGENDARY'] };
const PAGE = 12;
const VENDUS = 20;

@Injectable()
export class Market {
  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly clock: Clock,
    private readonly notices: Notices,
  ) {}

  private async assertOpen(player: Pick<Player, 'playDays'> | null) {
    const { features, limits } = await this.catalog.settings();
    if (!features.market) throw new AppError('FEATURE_OFF');
    if (!player) throw new AppError('UNAUTHENTICATED');
    if (player.playDays < limits.marketDays) throw new AppError('MARKET_CLOSED', { playDays: player.playDays, marketDays: limits.marketDays });
  }

  private async visitor(playerId: string) {
    await this.assertOpen(await this.db.player.findUnique({ where: { id: playerId }, select: { playDays: true } }));
  }

  /** Les annonces des autres, les plus récentes d'abord. Les joueurs bloqués ne se voient pas. */
  async list(playerId: string, filter: MarketFilter, cursor?: string) {
    await this.visitor(playerId);
    const c = readCursor(cursor);
    const raretes = RARETES[filter];
    const rows = await this.db.$queryRaw<{ id: string; copyId: string; blobId: string; number: number; price: number; createdAt: Date }[]>`
      SELECT l."id", l."copyId", c."blobId", c."number", l."price", l."createdAt"
      FROM "Listing" l JOIN "Copy" c ON c."id" = l."copyId"
      WHERE l."status" = 'ACTIVE' AND l."sellerId" <> ${playerId}::uuid
        ${raretes ? Prisma.sql`AND l."rarity" = ANY(${raretes}::"Rarity"[])` : Prisma.empty}
        ${c ? Prisma.sql`AND (l."createdAt", l."id") < (${c.at}, ${c.id}::uuid)` : Prisma.empty}
        AND NOT EXISTS (SELECT 1 FROM "Block" b WHERE (b."blockerId" = ${playerId}::uuid AND b."blockedId" = l."sellerId")
                                                  OR (b."blockerId" = l."sellerId" AND b."blockedId" = ${playerId}::uuid))
      ORDER BY l."createdAt" DESC, l."id" DESC LIMIT ${PAGE + 1}`;
    return page(rows, PAGE);
  }

  async buy(playerId: string, listingId: string, key: string) {
    const now = this.clock.now();
    let avis: Avis[] = [];
    const done = await this.db.action(playerId, key, 'buy', async (tx) => {
      const me = await lockMe(tx, playerId);
      await this.assertOpen(me);
      const seen = await tx.listing.findUnique({ where: { id: listingId } });
      if (!seen) throw new AppError('LISTING_GONE');
      if (seen.sellerId === playerId) throw new AppError('OWN_LISTING');
      const copy = (await lockCopies(tx, [seen.copyId])).get(seen.copyId);
      const blocked = await tx.block.count({
        where: {
          OR: [
            { blockerId: playerId, blockedId: seen.sellerId ?? playerId },
            { blockerId: seen.sellerId ?? playerId, blockedId: playerId },
          ],
        },
      });
      // Le premier arrivé gagne : le deuxième acheteur ne trouve plus d'annonce active.
      const sold = await tx.listing.updateMany({ where: { id: listingId, status: 'ACTIVE' }, data: { status: 'SOLD', buyerId: playerId, soldAt: now } });
      if (!copy || !sold.count || blocked || !seen.sellerId || copy.ownerId !== seen.sellerId) throw new AppError('LISTING_GONE');
      const drops = await moveDrops(tx, playerId, -seen.price, 'PURCHASE', listingId);
      const already = await tx.copy.count({ where: { ownerId: playerId, blobId: copy.blobId } });
      await giveCopy(tx, copy.id, playerId, now);
      avis = [{ to: seen.sellerId, type: 'SALE', data: { playerId, blobId: copy.blobId, drops: seen.price } }];
      await this.notices.write(tx, avis);
      return { copy: view(copy), drops, isNew: already === 0 };
    });
    this.notices.announce(avis);
    return done;
  }

  async sell(playerId: string, copyId: string, price: number, key: string) {
    const { limits } = await this.catalog.settings();
    if (price < limits.priceMin || price > limits.priceMax) throw new AppError('PRICE_REFUSED', { min: limits.priceMin, max: limits.priceMax });
    const now = this.clock.now();
    try {
      return await this.db.action(playerId, key, 'sell', async (tx) => {
        await this.assertOpen(await lockMe(tx, playerId));
        const copy = (await lockCopies(tx, [copyId])).get(copyId);
        if (!copy || copy.ownerId !== playerId) throw new AppError('NOT_FOUND');
        if (await isListed(tx, copyId)) throw new AppError('ALREADY_LISTED');
        const { rarity } = await tx.blob.findUniqueOrThrow({ where: { id: copy.blobId }, select: { rarity: true } });
        const listing = await tx.listing.create({ data: { copyId, sellerId: playerId, price, rarity, createdAt: now } });
        // Un blob en vente ne s'échange pas : les propositions en attente tombent.
        await dropTradesOn(tx, [copyId], now);
        return { id: listing.id, copy: view(copy), price };
      });
    } catch (e) {
      if (isDuplicate(e)) throw new AppError('ALREADY_LISTED');
      throw e;
    }
  }

  async withdraw(playerId: string, listingId: string) {
    const done = await this.db.listing.updateMany({ where: { id: listingId, sellerId: playerId, status: 'ACTIVE' }, data: { status: 'WITHDRAWN' } });
    if (!done.count) throw new AppError('LISTING_GONE');
  }

  /** « Mes ventes » : ce qui est en vente, puis les derniers vendus. */
  async sales(playerId: string) {
    const select = { id: true, price: true, soldAt: true, claimedAt: true, buyer: { select: { name: true } }, copy: { select: { id: true, blobId: true, number: true } } } as const;
    const [active, sold] = await Promise.all([
      this.db.listing.findMany({ where: { sellerId: playerId, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, take: 100, select }),
      // Les ventes non récupérées d'abord : aucune ne peut se perdre au fond de la liste.
      this.db.listing.findMany({ where: { sellerId: playerId, status: 'SOLD' }, orderBy: [{ claimedAt: { sort: 'desc', nulls: 'first' } }, { soldAt: 'desc' }], take: VENDUS, select }),
    ]);
    return {
      active: active.map((l) => ({ id: l.id, price: l.price, copy: l.copy })),
      sold: sold.map((l) => ({ id: l.id, price: l.price, copy: l.copy, buyer: l.buyer?.name ?? null, claimed: !!l.claimedAt })),
    };
  }

  /** Le vendeur récupère ses gouttes. Une vente ne se récupère qu'une fois. */
  async claim(playerId: string, listingId: string, key: string) {
    const now = this.clock.now();
    return this.db.action(playerId, key, 'claim', async (tx) => {
      await lockMe(tx, playerId);
      const done = await tx.listing.updateMany({ where: { id: listingId, sellerId: playerId, status: 'SOLD', claimedAt: null }, data: { claimedAt: now } });
      if (!done.count) throw new AppError('LISTING_GONE');
      const { price } = await tx.listing.findUniqueOrThrow({ where: { id: listingId }, select: { price: true } });
      return { gained: price, drops: await moveDrops(tx, playerId, price, 'SALE', listingId) };
    });
  }
}
