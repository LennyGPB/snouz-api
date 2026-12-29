import { Injectable } from '@nestjs/common';
import { Bubbles } from '../bubbles/bubbles.service.js';
import { Collection } from '../bubbles/collection.service.js';
import { Catalog } from '../catalog/catalog.service.js';
import { Clock } from '../common/clock.js';
import { AppError } from '../common/errors.js';
import { Db, isDuplicate, type Tx } from '../db/db.service.js';
import { checkMe, lockMe, lockPlayers } from '../db/ledger.js';
import type { ReportReason } from '../generated/prisma/client.js';
import { Notices, type Avis } from '../notices/notices.service.js';

const pair = (x: string, y: string) => (x < y ? { aId: x, bId: y } : { aId: y, bId: x });

@Injectable()
export class Friends {
  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly bubbles: Bubbles,
    private readonly collection: Collection,
    private readonly notices: Notices,
    private readonly clock: Clock,
  ) {}

  /** Tous les amis d'un coup : leur nombre est limité par `friendsMax`. */
  async list(playerId: string) {
    const { friendsMax } = (await this.catalog.settings()).limits;
    const items = await this.db.$queryRaw<{ id: string; name: string | null; avatarBlobId: string | null; blobs: number }[]>`
      SELECT p."id", p."name", p."avatarBlobId",
             (SELECT count(*)::int FROM "Copy" c WHERE c."ownerId" = p."id") AS "blobs"
      FROM (SELECT "bId" AS "id", "createdAt" FROM "Friendship" WHERE "aId" = ${playerId}::uuid
            UNION ALL SELECT "aId", "createdAt" FROM "Friendship" WHERE "bId" = ${playerId}::uuid) f
      JOIN "Player" p ON p."id" = f."id"
      ORDER BY f."createdAt" LIMIT ${friendsMax}`;
    return { items };
  }

  async assertFriend(playerId: string, friendId: string, tx: Tx = this.db) {
    if (playerId === friendId || !(await tx.friendship.count({ where: pair(playerId, friendId) }))) throw new AppError('NOT_FRIENDS');
  }

  /** Un code juste fait deux amis, tout de suite. Un joueur bloqué ou banni donne la même réponse qu'un code inconnu. */
  async addByCode(playerId: string, code: string) {
    const { friendsMax } = (await this.catalog.settings()).limits;
    const target = await this.db.player.findUnique({ where: { friendCode: code }, select: { id: true } });
    if (target?.id === playerId) throw new AppError('OWN_CODE');
    if (!target) throw new AppError('CODE_UNKNOWN');
    try {
      return await this.db.tx(async (tx) => {
        const players = await lockPlayers(tx, [playerId, target.id]);
        checkMe(players.get(playerId));
        const friend = players.get(target.id);
        const blocked = await tx.block.count({
          where: {
            OR: [
              { blockerId: playerId, blockedId: target.id },
              { blockerId: target.id, blockedId: playerId },
            ],
          },
        });
        if (!friend || friend.bannedAt || blocked) throw new AppError('CODE_UNKNOWN');
        for (const id of [playerId, target.id]) {
          if ((await tx.friendship.count({ where: { OR: [{ aId: id }, { bId: id }] } })) >= friendsMax) throw new AppError('FRIENDS_FULL');
        }
        await tx.friendship.create({ data: pair(playerId, target.id) });
        return { id: friend.id, name: friend.name, avatarBlobId: friend.avatarBlobId };
      });
    } catch (e) {
      if (isDuplicate(e)) throw new AppError('ALREADY_FRIENDS');
      throw e;
    }
  }

  /** Entrer dans le bocal d'un ami. La première visite du jour gagne la 2e bulle. */
  async visit(playerId: string, friendId: string) {
    const { key } = await this.bubbles.today();
    const { earned, avis } = await this.db.tx(async (tx) => {
      await lockMe(tx, playerId);
      await this.assertFriend(playerId, friendId, tx);
      const earned = await this.bubbles.earnSecond(tx, playerId, 'visit');
      const nouvelle = await tx.$executeRaw`
        INSERT INTO "Visit" ("visitorId", "hostId", "day") VALUES (${playerId}::uuid, ${friendId}::uuid, ${key}::date)
        ON CONFLICT DO NOTHING`;
      const avis: Avis[] = nouvelle ? [{ to: friendId, type: 'VISIT', data: { playerId, earned } }] : [];
      await this.notices.write(tx, avis);
      return { earned, avis };
    });
    this.notices.announce(avis);
    const [friend, total, jar, theirs, mine, proposed] = await Promise.all([
      this.db.player.findUnique({ where: { id: friendId }, select: { id: true, name: true, avatarBlobId: true } }),
      this.db.copy.count({ where: { ownerId: friendId } }),
      this.collection.jar(friendId),
      this.collection.counts(friendId),
      this.collection.counts(playerId),
      this.db.trade.findMany({
        where: { fromId: playerId, toId: friendId, status: 'PENDING', expiresAt: { gt: this.clock.now() } },
        take: 50,
        select: { id: true, wantedId: true, offered: { select: { blobId: true } } },
      }),
    ]);
    if (!friend) throw new AppError('NOT_FRIENDS');
    const have = new Set(mine.map((m) => m.blobId));
    return { friend, total, jar, missing: theirs.map((b) => b.blobId).filter((b) => !have.has(b)), earned, proposed: proposed.map((p) => ({ id: p.id, wantedId: p.wantedId, blobId: p.offered.blobId })) };
  }

  async remove(playerId: string, friendId: string) {
    await this.db.tx(async (tx) => {
      await this.separate(tx, playerId, friendId);
    });
  }

  async block(playerId: string, targetId: string) {
    if (playerId === targetId) throw new AppError('BAD_REQUEST');
    await this.db.tx(async (tx) => {
      const players = await lockPlayers(tx, [playerId, targetId]);
      checkMe(players.get(playerId));
      // On ne bloque que quelqu'un qu'on a croisé : un identifiant au hasard ne dit rien.
      if (!players.has(targetId)) throw new AppError('NOT_FOUND');
      await this.assertKnown(tx, playerId, targetId);
      await tx.block.createMany({ data: [{ blockerId: playerId, blockedId: targetId }], skipDuplicates: true });
      await this.separate(tx, playerId, targetId);
    });
  }

  async blocked(playerId: string) {
    const rows = await this.db.block.findMany({
      where: { blockerId: playerId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { blocked: { select: { id: true, name: true } } },
    });
    return { items: rows.map((r) => r.blocked) };
  }

  async unblock(playerId: string, targetId: string) {
    await this.db.block.deleteMany({ where: { blockerId: playerId, blockedId: targetId } });
  }

  async report(playerId: string, targetId: string, reason: ReportReason) {
    const { limits } = await this.catalog.settings();
    const { start } = await this.bubbles.today();
    await this.db.tx(async (tx) => {
      await lockMe(tx, playerId);
      await this.assertKnown(tx, playerId, targetId);
      if ((await tx.report.count({ where: { reporterId: playerId, createdAt: { gte: start } } })) >= limits.reportsPerDay) throw new AppError('TOO_MANY');
      // Le même signalement encore ouvert ne compte qu'une fois.
      const deja = await tx.report.count({ where: { reporterId: playerId, targetId, reason, status: 'OPEN' } });
      if (!deja) await tx.report.create({ data: { reporterId: playerId, targetId, reason } });
    });
  }

  private async assertKnown(tx: Tx, me: string, other: string) {
    const [friends, trades, blocked] = [
      await tx.friendship.count({ where: pair(me, other) }),
      await tx.trade.count({
        where: {
          OR: [
            { fromId: me, toId: other },
            { fromId: other, toId: me },
          ],
        },
      }),
      await tx.block.count({ where: { blockerId: me, blockedId: other } }),
    ];
    if (me === other || friends + trades + blocked === 0) throw new AppError('NOT_FOUND');
  }

  private async separate(tx: Tx, me: string, other: string) {
    await tx.friendship.deleteMany({ where: pair(me, other) });
    await tx.trade.updateMany({
      where: {
        status: 'PENDING',
        OR: [
          { fromId: me, toId: other },
          { fromId: other, toId: me },
        ],
      },
      data: { status: 'CANCELLED' },
    });
  }
}
