import { Injectable } from '@nestjs/common';
import { Catalog } from '../catalog/catalog.service.js';
import { addDays, asDate, Clock, dayStart, gameDay } from '../common/clock.js';
import { AppError } from '../common/errors.js';
import { Db, type Tx } from '../db/db.service.js';
import { dropTradesOn, hatch, isListed, lockCopies, lockMe, moveDrops } from '../db/ledger.js';
import type { Copy, Player } from '../generated/prisma/client.js';

export type EarnReason = 'visit' | 'trade';

@Injectable()
export class Bubbles {
  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly clock: Clock,
  ) {}

  async today() {
    const { resetHour } = (await this.catalog.settings()).limits;
    const now = this.clock.now();
    const key = gameDay(now, resetHour);
    return { now, key, date: asDate(key), start: dayStart(key, resetHour), next: dayStart(addDays(key, 1), resetHour) };
  }

  /** Où en est le joueur aujourd'hui. Calculé à la demande : rien ne tourne la nuit. */
  async state(playerId: string, tx: Tx = this.db) {
    const t = await this.today();
    const [draws, earned] = await Promise.all([
      tx.draw.findMany({
        where: { playerId, day: t.date },
        orderBy: { createdAt: 'desc' },
        select: { kind: true, copy: { select: { id: true, blobId: true, number: true } } },
        take: 20,
      }),
      tx.bubbleDay.findUnique({ where: { playerId_day: { playerId, day: t.date } } }),
    ]);
    const has = (kind: string) => draws.some((d) => d.kind === kind);
    const first = has('DAILY') ? ('opened' as const) : ('ready' as const);
    const second = has('EARNED') ? ('opened' as const) : earned ? ('ready' as const) : ('locked' as const);
    const kind = first === 'ready' ? 'DAILY' : second === 'ready' ? 'EARNED' : null;
    return {
      first,
      second,
      /** Le blob endormi dans la bulle à ouvrir : l'app montre sa silhouette. */
      sleeping: kind && (await this.catalog.drawBlob(ticket(playerId, t.key, kind))).id,
      nextAt: t.next,
      last: draws[0]?.copy ?? null,
    };
  }

  async open(playerId: string, key: string) {
    const t = await this.today();
    const { gains } = await this.catalog.settings();
    return this.db.action(playerId, key, 'open', async (tx) => {
      const me = await lockMe(tx, playerId);
      const { first, second } = await this.state(playerId, tx);
      if (first === 'opened' && second === 'opened') throw new AppError('NO_BUBBLE');
      if (first === 'opened' && second === 'locked') throw new AppError('BUBBLE_LOCKED');
      const kind = first === 'ready' ? 'DAILY' : 'EARNED';
      const blob = await this.catalog.drawBlob(ticket(playerId, t.key, kind));
      const already = await tx.copy.count({ where: { ownerId: playerId, blobId: blob.id } });
      const copy = await hatch(tx, blob.id, 'FREE', playerId, t.now);
      await tx.draw.create({ data: { playerId, copyId: copy.id, kind, day: t.date, createdAt: t.now } });
      const gained = kind === 'DAILY' ? gains.daily : 0;
      const drops = gained ? await moveDrops(tx, playerId, gained, 'DAILY_BUBBLE', t.key) : me.drops;
      const playDays = await this.countDay(tx, me, t.date);
      return { copy: view(copy), rarity: blob.rarity, isNew: already === 0, gained, drops, playDays, bubble: await this.state(playerId, tx) };
    });
  }

  /** Un jour de jeu de plus, si c'est la première bulle de ce jour. */
  private async countDay(tx: Tx, me: Player, day: Date) {
    if (me.lastPlayDay && me.lastPlayDay.getTime() >= day.getTime()) return me.playDays;
    await tx.player.update({ where: { id: me.id }, data: { playDays: { increment: 1 }, lastPlayDay: day } });
    return me.playDays + 1;
  }

  /** Donne la 2e bulle du jour. Une seule fois, quelle que soit l'action. */
  async earnSecond(tx: Tx, playerId: string, reason: EarnReason): Promise<boolean> {
    const { key } = await this.today();
    const added = await tx.$executeRaw`
      INSERT INTO "BubbleDay" ("playerId", "day", "earnedBy") VALUES (${playerId}::uuid, ${key}::date, ${reason})
      ON CONFLICT DO NOTHING`;
    return added > 0;
  }

  /** Relâche un doublon : l'exemplaire quitte le jeu, les gouttes arrivent. */
  async release(playerId: string, copyId: string, key: string) {
    const now = this.clock.now();
    const { gains } = await this.catalog.settings();
    return this.db.action(playerId, key, 'release', async (tx) => {
      const me = await lockMe(tx, playerId);
      const copy = (await lockCopies(tx, [copyId])).get(copyId);
      if (!copy || copy.ownerId !== playerId) throw new AppError('NOT_FOUND');
      if (await isListed(tx, copyId)) throw new AppError('ALREADY_LISTED');
      const count = await tx.copy.count({ where: { ownerId: playerId, blobId: copy.blobId } });
      if (count < 2) throw new AppError('LAST_ONE');
      const blob = await tx.blob.findUniqueOrThrow({ where: { id: copy.blobId }, select: { rarity: true } });
      const gained = copy.origin === 'PAID' ? 0 : gains[blob.rarity];
      await tx.copy.update({ where: { id: copyId }, data: { ownerId: null, releasedAt: now } });
      await dropTradesOn(tx, [copyId], now);
      const drops = gained ? await moveDrops(tx, playerId, gained, 'RELEASE', copyId) : me.drops;
      return { gained, drops, left: count - 1 };
    });
  }
}

const ticket = (playerId: string, day: string, kind: 'DAILY' | 'EARNED') => `${playerId}:${day}:${kind}`;

export const view = (c: Pick<Copy, 'id' | 'blobId' | 'number'>) => ({ id: c.id, blobId: c.blobId, number: c.number });
