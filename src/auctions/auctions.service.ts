import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Live } from '../accounts/live.js';
import { Catalog } from '../catalog/catalog.service.js';
import { Clock } from '../common/clock.js';
import { AppError } from '../common/errors.js';
import { Db, type Tx } from '../db/db.service.js';
import { checkMe, hatch, lockPlayers, moveDrops } from '../db/ledger.js';
import type { Auction } from '../generated/prisma/client.js';
import { Notices, type Avis } from '../notices/notices.service.js';
import { PUSH } from '../notices/texts.js';

const MAX_TIMEOUT = 2_000_000_000;
/** Après la fin, l'enchère reste visible un moment pour que chacun voie le résultat. */
const RESULT_MS = 10 * 60_000;

type Row = Auction & { leaderName: string | null; nextNumber: number };

@Injectable()
export class Auctions implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Enchères');
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly clock: Clock,
    private readonly live: Live,
    private readonly notices: Notices,
  ) {}

  /** Au démarrage : on remet les minuteries, et on règle ce qui s'est fini pendant l'arrêt. */
  async onApplicationBootstrap() {
    const rows = await this.db.auction.findMany({ where: { status: 'PLANNED', enabled: true } });
    for (const a of rows) this.plan(a);
  }

  onModuleDestroy() {
    for (const t of this.timers.values()) clearTimeout(t);
  }

  /** Une minuterie en mémoire, sans jamais interroger la base en attendant. */
  plan(a: Pick<Auction, 'id' | 'startsAt' | 'endsAt' | 'enabled' | 'status'>) {
    clearTimeout(this.timers.get(a.id));
    this.timers.delete(a.id);
    if (!a.enabled || a.status !== 'PLANNED') return;
    const now = this.clock.now().getTime();
    const opens = a.startsAt.getTime() > now;
    const wait = (opens ? a.startsAt.getTime() : a.endsAt.getTime()) - now;
    const timer = setTimeout(
      () => {
        if (wait > MAX_TIMEOUT) this.plan(a);
        else if (opens) {
          this.plan(a);
          void this.announceOpen().catch(() => this.logger.warn('Annonce impossible'));
        } else void this.settle(a.id).catch((e: Error) => this.logger.error(`Fin d'enchère à refaire : ${e.name}`));
      },
      Math.min(Math.max(wait, 0), MAX_TIMEOUT),
    );
    this.timers.set(a.id, timer);
  }

  /** « Quand une enchère ouvre », vers les téléphones. Ne lit la base que si les envois sont allumés. */
  private async announceOpen() {
    if (!(await this.catalog.publicView()).features.push) return;
    const devices = await this.db.deviceToken.findMany({ where: { player: { notifyAuction: true, bannedAt: null } }, select: { token: true, player: { select: { lang: true } } } });
    await this.notices.sendPush(devices.map((d) => ({ to: d.token, ...PUSH[d.player.lang === 'en' ? 'en' : 'fr'].AUCTION_OPEN, data: { type: 'AUCTION_OPEN' } })));
  }

  static minNext(a: Pick<Auction, 'leadAmount' | 'startPrice' | 'stepPercent'>) {
    return a.leadAmount === null ? a.startPrice : a.leadAmount + Math.max(1, Math.ceil((a.leadAmount * a.stepPercent) / 100));
  }

  private read(id?: string) {
    const now = this.clock.now();
    return this.db.$queryRaw<Row[]>`
      SELECT a.*, p."name" AS "leaderName", COALESCE(c."number", b."issued" + 1) AS "nextNumber"
      FROM "Auction" a JOIN "Blob" b ON b."id" = a."blobId"
      LEFT JOIN "Player" p ON p."id" = a."leaderId" LEFT JOIN "Copy" c ON c."id" = a."copyId"
      WHERE CASE WHEN ${id ?? null}::uuid IS NOT NULL THEN a."id" = ${id ?? null}::uuid AND a."enabled"
                 ELSE a."enabled" AND a."status" = 'PLANNED' AND a."endsAt" > ${new Date(now.getTime() - RESULT_MS)} END
      ORDER BY a."startsAt" LIMIT 1`;
  }

  view(a: Row, playerId: string) {
    const over = a.status !== 'PLANNED' || a.endsAt <= this.clock.now();
    return {
      id: a.id,
      blobId: a.blobId,
      number: a.nextNumber,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      state: a.status === 'CANCELLED' ? ('cancelled' as const) : over ? ('over' as const) : a.startsAt > this.clock.now() ? ('soon' as const) : ('live' as const),
      amount: a.leadAmount,
      leader: a.leaderId ? { name: a.leaderName, me: a.leaderId === playerId } : null,
      minNext: Auctions.minNext(a),
      copyId: a.leaderId === playerId ? a.copyId : null,
    };
  }

  /** La prochaine enchère, ou celle en cours. `null` : la planète disparaît de la Home. */
  async current(playerId: string) {
    if (!(await this.catalog.settings()).features.auctions) return null;
    for (let i = 0; i < 5; i++) {
      const [row] = await this.read();
      if (!row) return null;
      if (row.endsAt > this.clock.now()) return this.view(row, playerId);
      // L'API était éteinte à la fin : on règle maintenant.
      await this.settle(row.id);
    }
    return null;
  }

  async one(playerId: string, id: string) {
    let [row] = await this.read(id);
    if (row?.status === 'PLANNED' && row.endsAt <= this.clock.now()) {
      await this.settle(id);
      [row] = await this.read(id);
    }
    if (!row) throw new AppError('AUCTION_GONE');
    // Ce qui est revenu au joueur : sa plus haute mise, déjà rendue dès qu'il a été dépassé.
    const mine = await this.db.bid.aggregate({ where: { auctionId: id, playerId }, _max: { amount: true } });
    return { ...this.view(row, playerId), myBid: mine._max.amount };
  }

  async bid(playerId: string, id: string, amount: number, key: string) {
    const { features, auction: regle } = await this.catalog.settings();
    if (!features.auctions) throw new AppError('FEATURE_OFF');
    let passed: { id: string; drops: number } | null = null;
    let fresh = false;
    const drops = await this.db.action(playerId, key, 'bid', async (tx) => {
      passed = null;
      const a = await this.lock(tx, id);
      const now = this.clock.now();
      if (!a || !a.enabled || a.status !== 'PLANNED' || a.startsAt > now || a.endsAt <= now) throw new AppError('AUCTION_GONE');
      if (a.leaderId === playerId) throw new AppError('ALREADY_LEADING');
      const min = Auctions.minNext(a);
      if (amount < min) throw new AppError('BID_TOO_LOW', { min });
      const players = await lockPlayers(tx, a.leaderId ? [playerId, a.leaderId] : [playerId]);
      checkMe(players.get(playerId));
      const drops = await moveDrops(tx, playerId, -amount, 'BID', id);
      // La mise dépassée revient en entier, tout de suite.
      if (a.leaderId && a.leadAmount) passed = { id: a.leaderId, drops: await moveDrops(tx, a.leaderId, a.leadAmount, 'BID_REFUND', id) };
      await tx.bid.create({ data: { auctionId: id, playerId, amount, createdAt: now } });
      const extended = new Date(now.getTime() + regle.extendSeconds * 1000);
      await tx.auction.update({ where: { id }, data: { leaderId: playerId, leadAmount: amount, endsAt: extended > a.endsAt ? extended : a.endsAt } });
      fresh = true;
      return drops;
    });
    if (fresh) {
      const out = passed as { id: string; drops: number } | null;
      if (out) this.live.send(out.id, { type: 'drops', drops: out.drops });
      await this.publish(id);
    }
    const [row] = await this.read(id);
    if (!row) throw new AppError('AUCTION_GONE');
    return { drops, auction: this.view(row, playerId) };
  }

  private async lock(tx: Tx, id: string) {
    const [a] = await tx.$queryRaw<Auction[]>`SELECT * FROM "Auction" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return a as Auction | undefined;
  }

  /** Envoie l'état à tous ceux qui regardent, et remet la minuterie à l'heure. */
  async publish(id: string) {
    const [row] = await this.read(id);
    if (row) {
      this.plan(row);
      this.live.broadcast((playerId) => ({ type: 'auction', auction: this.view(row, playerId) }));
    } else {
      clearTimeout(this.timers.get(id));
      this.timers.delete(id);
      this.live.broadcast(() => ({ type: 'auction-gone', id }));
    }
  }

  /** Règle une enchère finie. Le verrou et le statut font qu'elle ne peut l'être qu'une fois. */
  async settle(id: string): Promise<boolean> {
    let avis: Avis[] = [];
    const done = await this.db.tx(async (tx) => {
      avis = [];
      const a = await this.lock(tx, id);
      const now = this.clock.now();
      if (!a || !a.enabled || a.status !== 'PLANNED') return false;
      if (a.endsAt > now) {
        this.plan(a);
        return false;
      }
      let copyId: string | null = null;
      if (a.leaderId) {
        await lockPlayers(tx, [a.leaderId]);
        copyId = (await hatch(tx, a.blobId, 'AUCTION', a.leaderId, now)).id;
        const bidders = await tx.bid.groupBy({ by: ['playerId'], where: { auctionId: id, playerId: { not: a.leaderId } }, _max: { amount: true } });
        avis = [
          { to: a.leaderId, type: 'AUCTION_WON', data: { blobId: a.blobId } },
          ...bidders.map((b): Avis => ({ to: b.playerId, type: 'AUCTION_LOST', data: { playerId: a.leaderId!, blobId: a.blobId, drops: b._max.amount ?? 0 } })),
        ];
        await this.notices.write(tx, avis);
      }
      await tx.auction.update({ where: { id }, data: { status: 'SETTLED', settledAt: now, copyId } });
      return true;
    });
    if (done) {
      await this.publish(id);
      this.notices.announce(avis);
    }
    return done;
  }

  /** Coupe ou annule : la mise en tête est rendue, et l'enchère repart de zéro si elle est rallumée. */
  async stop(id: string, change: { enabled?: false; status?: 'CANCELLED' }, tx: Tx) {
    const a = await this.lock(tx, id);
    if (!a || a.status !== 'PLANNED') throw new AppError('AUCTION_GONE');
    let refunded: { id: string; drops: number } | null = null;
    if (a.leaderId && a.leadAmount) {
      await lockPlayers(tx, [a.leaderId]);
      refunded = { id: a.leaderId, drops: await moveDrops(tx, a.leaderId, a.leadAmount, 'BID_REFUND', id) };
      await tx.bid.deleteMany({ where: { auctionId: id } });
    }
    await tx.auction.update({ where: { id }, data: { ...change, leaderId: null, leadAmount: null } });
    return refunded;
  }

  tellRefund(refunded: { id: string; drops: number } | null) {
    if (refunded) this.live.send(refunded.id, { type: 'drops', drops: refunded.drops });
  }
}
