import { Injectable } from '@nestjs/common';
import { Bubbles, view } from '../bubbles/bubbles.service.js';
import { Catalog } from '../catalog/catalog.service.js';
import { Clock } from '../common/clock.js';
import { AppError } from '../common/errors.js';
import { page, readCursor } from '../common/schemas.js';
import { Db, isDuplicate, type Tx } from '../db/db.service.js';
import { checkMe, giveCopy, isListed, lockCopies, lockMe, lockPlayers } from '../db/ledger.js';
import { Friends } from '../friends/friends.service.js';
import { Notices, type Avis } from '../notices/notices.service.js';

const PAGE = 20;
const DAY = 86_400_000;

@Injectable()
export class Trades {
  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly clock: Clock,
    private readonly friends: Friends,
    private readonly bubbles: Bubbles,
    private readonly notices: Notices,
  ) {}

  private async assertOn() {
    if (!(await this.catalog.settings()).features.trades) throw new AppError('FEATURE_OFF');
  }

  /** Verrouille les deux blobs, et vérifie que chacun est encore à la bonne personne et pas en vente. */
  private async checkCopies(tx: Tx, offered: { id: string; owner: string }, wanted: { id: string; owner: string }) {
    const copies = await lockCopies(tx, [offered.id, wanted.id]);
    const [o, w] = [copies.get(offered.id), copies.get(wanted.id)];
    if (!o || !w || o.ownerId !== offered.owner || w.ownerId !== wanted.owner) throw new AppError('COPY_GONE');
    if ((await isListed(tx, o.id)) || (await isListed(tx, w.id))) throw new AppError('COPY_GONE');
    return { o, w };
  }

  async propose(playerId: string, friendId: string, offeredId: string, wantedId: string, key: string) {
    await this.assertOn();
    const { limits } = await this.catalog.settings();
    const { start } = await this.bubbles.today();
    const now = this.clock.now();
    let avis: Avis[] = [];
    try {
      const done = await this.db.action(playerId, key, 'propose', async (tx) => {
        await lockMe(tx, playerId);
        await this.friends.assertFriend(playerId, friendId, tx);
        if ((await tx.trade.count({ where: { fromId: playerId, createdAt: { gte: start } } })) >= limits.tradesPerDay) throw new AppError('TRADE_LIMIT', { max: limits.tradesPerDay });
        const { o, w } = await this.checkCopies(tx, { id: offeredId, owner: playerId }, { id: wantedId, owner: friendId });
        // Une vieille proposition identique, déjà expirée, laisse la place.
        await tx.trade.updateMany({ where: { offeredId, wantedId, status: 'PENDING', expiresAt: { lte: now } }, data: { status: 'CANCELLED', resolvedAt: now } });
        const trade = await tx.trade.create({
          data: { fromId: playerId, toId: friendId, offeredId, wantedId, createdAt: now, expiresAt: new Date(now.getTime() + limits.tradeDays * DAY) },
        });
        avis = [{ to: friendId, type: 'TRADE_RECEIVED', data: { playerId, blobId: o.blobId, otherBlobId: w.blobId } }];
        await this.notices.write(tx, avis);
        return { id: trade.id };
      });
      this.notices.announce(avis);
      return done;
    } catch (e) {
      if (isDuplicate(e)) throw new AppError('ALREADY_PROPOSED');
      throw e;
    }
  }

  private waiting(playerId: string) {
    return { toId: playerId, status: 'PENDING' as const, expiresAt: { gt: this.clock.now() } };
  }

  countReceived(playerId: string) {
    return this.db.trade.count({ where: this.waiting(playerId) });
  }

  async received(playerId: string, cursor?: string) {
    const c = readCursor(cursor);
    const copy = { select: { id: true, blobId: true, number: true } };
    const rows = await this.db.trade.findMany({
      where: { ...this.waiting(playerId), ...(c && { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE + 1,
      select: { id: true, createdAt: true, from: { select: { id: true, name: true, avatarBlobId: true } }, offered: copy, wanted: copy },
    });
    return page(rows, PAGE);
  }

  async accept(playerId: string, tradeId: string, key: string) {
    await this.assertOn();
    const now = this.clock.now();
    let avis: Avis[] = [];
    const done = await this.db.action(playerId, key, 'accept', async (tx) => {
      const seen = await tx.trade.findUnique({ where: { id: tradeId } });
      if (!seen || seen.toId !== playerId) throw new AppError('TRADE_GONE');
      const players = await lockPlayers(tx, [playerId, seen.fromId]);
      checkMe(players.get(playerId));
      if (players.get(seen.fromId)?.bannedAt) throw new AppError('TRADE_GONE');
      const { o, w } = await this.checkCopies(tx, { id: seen.offeredId, owner: seen.fromId }, { id: seen.wantedId, owner: playerId });
      const taken = await tx.trade.updateMany({
        where: { id: tradeId, status: 'PENDING', expiresAt: { gt: now } },
        data: { status: 'ACCEPTED', resolvedAt: now },
      });
      if (!taken.count) throw new AppError('TRADE_GONE');
      await giveCopy(tx, o.id, playerId, now);
      await giveCopy(tx, w.id, seen.fromId, now);
      const earned = await this.bubbles.earnSecond(tx, playerId, 'trade');
      const theirs = await this.bubbles.earnSecond(tx, seen.fromId, 'trade');
      avis = [{ to: seen.fromId, type: 'TRADE_ACCEPTED', data: { playerId, blobId: w.blobId, otherBlobId: o.blobId, earned: theirs } }];
      await this.notices.write(tx, avis);
      return { got: view(o), gave: view(w), earned };
    });
    this.notices.announce(avis);
    return done;
  }

  async refuse(playerId: string, tradeId: string) {
    const done = await this.db.trade.updateMany({ where: { id: tradeId, toId: playerId, status: 'PENDING' }, data: { status: 'REFUSED', resolvedAt: this.clock.now() } });
    if (!done.count) throw new AppError('TRADE_GONE');
  }

  /** Celui qui a proposé change d'avis. */
  async cancel(playerId: string, tradeId: string) {
    const done = await this.db.trade.updateMany({ where: { id: tradeId, fromId: playerId, status: 'PENDING' }, data: { status: 'CANCELLED', resolvedAt: this.clock.now() } });
    if (!done.count) throw new AppError('TRADE_GONE');
  }
}
