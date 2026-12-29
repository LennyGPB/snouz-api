import { Injectable } from '@nestjs/common';
import { Sessions } from '../accounts/sessions.service.js';
import { Auctions } from '../auctions/auctions.service.js';
import { Catalog } from '../catalog/catalog.service.js';
import { settingsSchema, type SettingKey } from '../catalog/settings.js';
import { AppError } from '../common/errors.js';
import { Db, isDuplicate, type Tx } from '../db/db.service.js';
import { dropTradesOn } from '../db/ledger.js';
import { Prisma } from '../generated/prisma/client.js';

export type AuctionInput = { blobId: string; startsAt: Date; minutes: number; startPrice: number; stepPercent: number };
const PAGE = 50;

/** Chaque action change la base et le journal dans la même transaction. */
@Injectable()
export class Admin {
  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly auctions: Auctions,
    private readonly sessions: Sessions,
  ) {}

  private log(tx: Tx, adminId: string, action: string, target?: string, details?: object) {
    return tx.adminLog.create({ data: { adminId, action, target, details: details as Prisma.InputJsonValue } });
  }

  findAdmin(email: string) {
    return this.db.player.findFirst({ where: { email, role: 'ADMIN', bannedAt: null }, select: { id: true } });
  }

  auctionsPage() {
    return this.db.auction.findMany({ orderBy: { startsAt: 'desc' }, take: PAGE, include: { blob: { select: { name: true } }, leader: { select: { name: true } }, _count: { select: { bids: true } } } });
  }

  auction(id: string) {
    return this.db.auction.findUnique({ where: { id } });
  }

  private dates(a: AuctionInput) {
    if (a.startsAt.getTime() < Date.now() - 60_000) throw new AppError('BAD_REQUEST');
    return { blobId: a.blobId, startsAt: a.startsAt, endsAt: new Date(a.startsAt.getTime() + a.minutes * 60_000), startPrice: a.startPrice, stepPercent: a.stepPercent };
  }

  async createAuction(adminId: string, input: AuctionInput) {
    if (!(await this.catalog.blob(input.blobId))) throw new AppError('BAD_REQUEST');
    await this.db.tx(async (tx) => {
      const a = await tx.auction.create({ data: this.dates(input) });
      await this.log(tx, adminId, 'enchère créée', a.id, { ...input });
    });
  }

  /** Modifiable tant qu'elle n'a pas commencé : on ne change pas les règles sous les joueurs. */
  async editAuction(adminId: string, id: string, input: AuctionInput) {
    if (!(await this.catalog.blob(input.blobId))) throw new AppError('BAD_REQUEST');
    await this.db.tx(async (tx) => {
      const done = await tx.auction.updateMany({ where: { id, status: 'PLANNED', leaderId: null, OR: [{ enabled: false }, { startsAt: { gt: new Date() } }] }, data: this.dates(input) });
      if (!done.count) throw new AppError('AUCTION_GONE');
      await this.alone(tx, id);
      await this.log(tx, adminId, 'enchère modifiée', id, { ...input });
    });
    await this.auctions.publish(id);
  }

  /** Une seule enchère à la fois : les joueurs n'en voient qu'une. */
  private async alone(tx: Tx, id: string) {
    const a = await tx.auction.findUniqueOrThrow({ where: { id } });
    if (!a.enabled) return;
    const other = await tx.auction.count({ where: { id: { not: id }, enabled: true, status: 'PLANNED', startsAt: { lt: a.endsAt }, endsAt: { gt: a.startsAt } } });
    if (other) throw new AppError('BAD_REQUEST');
  }

  async enableAuction(adminId: string, id: string) {
    await this.db.tx(async (tx) => {
      const done = await tx.auction.updateMany({ where: { id, status: 'PLANNED', enabled: false, endsAt: { gt: new Date() } }, data: { enabled: true } });
      if (!done.count) throw new AppError('AUCTION_GONE');
      await this.alone(tx, id);
      await this.log(tx, adminId, 'enchère activée', id);
    });
    await this.auctions.publish(id);
  }

  async stopAuction(adminId: string, id: string, cancel: boolean) {
    const refunded = await this.db.tx(async (tx) => {
      const r = await this.auctions.stop(id, cancel ? { status: 'CANCELLED', enabled: false } : { enabled: false }, tx);
      await this.log(tx, adminId, cancel ? 'enchère annulée' : 'enchère désactivée', id, r ? { rendu: true } : undefined);
      return r;
    });
    this.auctions.tellRefund(refunded);
    await this.auctions.publish(id);
  }

  reports() {
    return this.db.report.findMany({
      where: { status: 'OPEN' },
      orderBy: { createdAt: 'asc' },
      take: PAGE,
      include: { target: { select: { id: true, name: true, bannedAt: true, _count: { select: { reportsGot: true } } } } },
    });
  }

  async closeReport(adminId: string, id: string) {
    await this.db.tx(async (tx) => {
      await tx.report.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } });
      await this.log(tx, adminId, 'signalement classé', id);
    });
  }

  /** Banni : plus de session, plus d'annonce, plus d'échange. Ses mises en tête sont rendues. */
  async ban(adminId: string, playerId: string) {
    const led = await this.db.auction.findMany({ where: { leaderId: playerId, status: 'PLANNED' }, select: { id: true } });
    await this.db.tx(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Auction" WHERE "leaderId" = ${playerId}::uuid AND "status" = 'PLANNED' ORDER BY "id" FOR UPDATE`;
      const done = await tx.player.updateMany({ where: { id: playerId, role: 'PLAYER', bannedAt: null }, data: { bannedAt: new Date() } });
      if (!done.count) throw new AppError('NOT_FOUND');
      for (const a of led) await this.auctions.stop(a.id, {}, tx);
      const copies = await tx.copy.findMany({ where: { ownerId: playerId }, select: { id: true } });
      await dropTradesOn(
        tx,
        copies.map((c) => c.id),
        new Date(),
      );
      await tx.listing.updateMany({ where: { sellerId: playerId, status: 'ACTIVE' }, data: { status: 'WITHDRAWN' } });
      await tx.report.updateMany({ where: { targetId: playerId, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } });
      await this.log(tx, adminId, 'joueur banni', playerId);
    });
    await this.sessions.closeAll(playerId);
    for (const a of led) await this.auctions.publish(a.id);
  }

  async unban(adminId: string, playerId: string) {
    await this.db.tx(async (tx) => {
      await tx.player.updateMany({ where: { id: playerId }, data: { bannedAt: null } });
      await this.log(tx, adminId, 'joueur débanni', playerId);
    });
  }

  /** Le nom est effacé : l'app demande d'en choisir un autre, et le code ami est refait. */
  async forceRename(adminId: string, playerId: string) {
    await this.db.tx(async (tx) => {
      const done = await tx.player.updateMany({ where: { id: playerId }, data: { name: null } });
      if (!done.count) throw new AppError('NOT_FOUND');
      await tx.report.updateMany({ where: { targetId: playerId, status: 'OPEN', reason: 'NAME' }, data: { status: 'CLOSED', closedAt: new Date() } });
      await this.log(tx, adminId, 'nom à changer', playerId);
    });
  }

  bannedPlayers() {
    return this.db.player.findMany({ where: { bannedAt: { not: null } }, orderBy: { bannedAt: 'desc' }, take: PAGE, select: { id: true, name: true, bannedAt: true } });
  }

  async saveSettings(adminId: string, key: SettingKey, raw: unknown) {
    const lu = settingsSchema.shape[key].safeParse(raw);
    if (!lu.success) throw new AppError('BAD_REQUEST');
    const before = (await this.catalog.settings())[key];
    await this.db.tx(async (tx) => {
      await tx.setting.upsert({ where: { key }, create: { key, value: lu.data }, update: { value: lu.data } });
      await this.log(tx, adminId, `réglage ${key}`, undefined, { avant: before, apres: lu.data });
    });
    this.catalog.reload();
  }

  /** Prix en centimes. Vide : le pack affiche « Bientôt ». */
  async savePack(adminId: string, size: number, data: { price: number | null; productId: string | null }) {
    try {
      await this.db.tx(async (tx) => {
        const before = await tx.pack.findUnique({ where: { size }, select: { price: true, productId: true } });
        if (!before) throw new AppError('NOT_FOUND');
        await tx.pack.update({ where: { size }, data });
        await this.log(tx, adminId, 'pack modifié', String(size), { avant: before, apres: data });
      });
    } catch (e) {
      // Le même produit ne peut pas vendre deux packs.
      throw isDuplicate(e) ? new AppError('BAD_REQUEST') : e;
    }
    this.catalog.reload();
  }

  logs() {
    return this.db.adminLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }
}
