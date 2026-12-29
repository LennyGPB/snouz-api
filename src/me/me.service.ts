import { Injectable, Logger } from '@nestjs/common';
import { Auctions } from '../auctions/auctions.service.js';
import { Bubbles } from '../bubbles/bubbles.service.js';
import { Catalog } from '../catalog/catalog.service.js';
import { Clock } from '../common/clock.js';
import { AppError } from '../common/errors.js';
import type { Lang } from '../common/schemas.js';
import { Db } from '../db/db.service.js';
import { Prisma } from '../generated/prisma/client.js';

const DAY = 86_400_000;
const LOT = 200;
type Counts = { notices: number; trades: number; copies: number; kinds: number; friends: number; swaps: number; toClaim: number };
export type Prefs = { lang?: Lang; notifyBubble?: boolean; notifyAuction?: boolean; notifyTrades?: boolean; avatarBlobId?: string };

@Injectable()
export class MeService {
  private readonly logger = new Logger('Ménage');
  private lastSweep = 0;

  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly bubbles: Bubbles,
    private readonly auctions: Auctions,
    private readonly clock: Clock,
  ) {}

  /** Une seule requête à l'ouverture de l'app : tout ce que montrent la Home et le Profil. */
  async home(playerId: string) {
    const now = this.clock.now();
    const [player, bubble, auction, [counts], today] = await Promise.all([
      this.db.player.findUnique({ where: { id: playerId } }),
      this.bubbles.state(playerId),
      this.auctions.current(playerId),
      this.db.$queryRaw<Counts[]>`SELECT
        (SELECT count(*)::int FROM "Notice" WHERE "playerId" = ${playerId}::uuid) AS "notices",
        (SELECT count(*)::int FROM "Trade" WHERE "toId" = ${playerId}::uuid AND "status" = 'PENDING' AND "expiresAt" > ${now}) AS "trades",
        (SELECT count(*)::int FROM "Copy" WHERE "ownerId" = ${playerId}::uuid) AS "copies",
        (SELECT count(DISTINCT "blobId")::int FROM "Copy" WHERE "ownerId" = ${playerId}::uuid) AS "kinds",
        (SELECT count(*)::int FROM "Friendship" WHERE "aId" = ${playerId}::uuid OR "bId" = ${playerId}::uuid) AS "friends",
        (SELECT count(*)::int FROM "Trade" WHERE "status" = 'ACCEPTED' AND ("toId" = ${playerId}::uuid OR "fromId" = ${playerId}::uuid)) AS "swaps",
        (SELECT count(*)::int FROM "Listing" WHERE "sellerId" = ${playerId}::uuid AND "status" = 'SOLD' AND "claimedAt" IS NULL) AS "toClaim"`,
      this.bubbles.today(),
    ]);
    if (!player) throw new AppError('UNAUTHENTICATED');
    if (player.bannedAt) throw new AppError('BANNED');
    const bubbleNotice = bubble.first === 'ready' && player.bubbleNoticeDay?.getTime() !== today.date.getTime();
    void this.sweep(now);
    return {
      now,
      player: {
        id: player.id,
        name: player.name,
        friendCode: player.friendCode,
        drops: player.drops,
        avatarBlobId: player.avatarBlobId,
        playDays: player.playDays,
        lang: player.lang,
        notifyBubble: player.notifyBubble,
        notifyAuction: player.notifyAuction,
        notifyTrades: player.notifyTrades,
      },
      bubble,
      bubbleNotice: bubbleNotice ? today.start : null,
      auction,
      counts,
      catalog: await this.catalog.publicView(),
    };
  }

  /** « Tout avaler », ou seulement l'avis de la bulle du jour. */
  async eatBubbleNotice(playerId: string) {
    const { date } = await this.bubbles.today();
    await this.db.player.updateMany({ where: { id: playerId }, data: { bubbleNoticeDay: date } });
  }

  async update(playerId: string, prefs: Prefs) {
    if (prefs.avatarBlobId && !(await this.db.copy.count({ where: { ownerId: playerId, blobId: prefs.avatarBlobId } }))) throw new AppError('NOT_FOUND');
    await this.db.player.updateMany({ where: { id: playerId }, data: prefs });
  }

  async addDevice(playerId: string, token: string, platform: string) {
    await this.db.tx(async (tx) => {
      await tx.deviceToken.upsert({ where: { token }, create: { token, playerId, platform }, update: { playerId, platform } });
      const vieux = await tx.deviceToken.findMany({ where: { playerId }, orderBy: { createdAt: 'desc' }, skip: 5, select: { token: true } });
      if (vieux.length) await tx.deviceToken.deleteMany({ where: { token: { in: vieux.map((v) => v.token) } } });
    });
  }

  async removeDevice(playerId: string, token: string) {
    await this.db.deviceToken.deleteMany({ where: { playerId, token } });
  }

  /** Petit ménage, au plus une fois par heure, pendant que la base est déjà réveillée par un joueur. */
  private async sweep(now: Date) {
    if (now.getTime() - this.lastSweep < 3_600_000) return;
    this.lastSweep = now.getTime();
    const avant = (days: number) => new Date(now.getTime() - days * DAY);
    const lots = [
      Prisma.sql`DELETE FROM "LoginCode" WHERE "id" IN (SELECT "id" FROM "LoginCode" WHERE "expiresAt" < ${avant(1)} LIMIT ${LOT})`,
      Prisma.sql`DELETE FROM "Session" WHERE "id" IN (SELECT "id" FROM "Session" WHERE "expiresAt" < ${now} LIMIT ${LOT})`,
      Prisma.sql`DELETE FROM "PlayerAction" WHERE ctid IN (SELECT ctid FROM "PlayerAction" WHERE "createdAt" < ${avant(2)} LIMIT ${LOT})`,
      Prisma.sql`DELETE FROM "Notice" WHERE "id" IN (SELECT "id" FROM "Notice" WHERE "createdAt" < ${avant(60)} LIMIT ${LOT})`,
      Prisma.sql`DELETE FROM "Visit" WHERE ctid IN (SELECT ctid FROM "Visit" WHERE "day" < ${avant(30)} LIMIT ${LOT})`,
    ];
    try {
      for (const lot of lots) await this.db.$executeRaw(lot);
    } catch (e) {
      this.logger.warn(`Ménage remis à plus tard : ${(e as Error).name}`);
    }
  }
}
