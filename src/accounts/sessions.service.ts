import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { AppError } from '../common/errors.js';
import { Db, type Tx } from '../db/db.service.js';
import type { SessionKind } from '../generated/prisma/client.js';
import { Live } from './live.js';
import { ACCESS_SECONDS, hash, same, secret, Tokens } from './tokens.js';

const DAY = 86_400_000;
const LIFE = { APP: 60 * DAY, ADMIN: DAY / 2 };

@Injectable()
export class Sessions {
  constructor(
    private readonly db: Db,
    private readonly tokens: Tokens,
    private readonly clock: Clock,
    private readonly live: Live,
  ) {}

  async open(playerId: string, kind: SessionKind = 'APP', tx: Tx = this.db) {
    const key = secret();
    const session = await tx.session.create({
      data: { playerId, kind, secretHash: hash(key), expiresAt: new Date(this.clock.now().getTime() + LIFE[kind]) },
    });
    return { sessionId: session.id, refreshToken: `${session.id}.${key}` };
  }

  async tokensFor(playerId: string, tx: Tx = this.db) {
    const { sessionId, refreshToken } = await this.open(playerId, 'APP', tx);
    return { accessToken: await this.tokens.access(playerId, sessionId), expiresIn: ACCESS_SECONDS, refreshToken };
  }

  /**
   * Le jeton change à chaque usage. Celui d'avant reste bon tant que le nouveau n'a pas servi :
   * la réponse a pu se perdre en route. Tout autre jeton coupe la session, volée ou non.
   */
  async refresh(token: string) {
    const [id, key] = token.split('.');
    const now = this.clock.now();
    const result = await this.db.tx(async (tx) => {
      const [s] = await tx.$queryRaw<{ playerId: string; secretHash: string; previousHash: string | null; bannedAt: Date | null }[]>`
        SELECT s."playerId", s."secretHash", s."previousHash", p."bannedAt" FROM "Session" s JOIN "Player" p ON p."id" = s."playerId"
        WHERE s."id" = ${id}::uuid AND s."kind" = 'APP' AND s."revokedAt" IS NULL AND s."expiresAt" > ${now}
        FOR UPDATE OF s`;
      if (!s) return null;
      const given = hash(key);
      const lost = s.previousHash !== null && same(s.previousHash, given);
      if (s.bannedAt || !(lost || same(s.secretHash, given))) {
        await tx.session.update({ where: { id }, data: { revokedAt: now } });
        return { stolen: true as const, playerId: s.playerId, banned: !!s.bannedAt };
      }
      const next = secret();
      await tx.session.update({ where: { id }, data: { secretHash: hash(next), previousHash: given, expiresAt: new Date(now.getTime() + LIFE.APP) } });
      return { stolen: false as const, playerId: s.playerId, next };
    });
    if (!result) throw new AppError('UNAUTHENTICATED');
    if (result.stolen) {
      this.cut([id]);
      throw new AppError(result.banned ? 'BANNED' : 'UNAUTHENTICATED');
    }
    return { accessToken: await this.tokens.access(result.playerId, id), expiresIn: ACCESS_SECONDS, refreshToken: `${id}.${result.next}` };
  }

  async close(sessionId: string) {
    await this.db.session.updateMany({ where: { id: sessionId }, data: { revokedAt: this.clock.now() } });
    this.cut([sessionId]);
  }

  /** Coupe toutes les sessions d'un joueur, tout de suite. */
  async closeAll(playerId: string) {
    const rows = await this.db.session.findMany({ where: { playerId, revokedAt: null }, select: { id: true } });
    await this.db.session.updateMany({ where: { playerId, revokedAt: null }, data: { revokedAt: this.clock.now() } });
    this.cut(rows.map((r) => r.id));
  }

  cut(ids: string[]) {
    this.tokens.revoke(ids);
    this.live.dropSessions(ids);
  }

  async readAdmin(token: string | undefined) {
    const [id, key] = (token ?? '').split('.');
    if (!/^[0-9a-f-]{36}$/.test(id) || !key) return null;
    const s = await this.db.session.findFirst({
      where: { id, kind: 'ADMIN', revokedAt: null, expiresAt: { gt: this.clock.now() }, player: { role: 'ADMIN', bannedAt: null } },
    });
    return s && same(s.secretHash, hash(key)) ? { sessionId: s.id, adminId: s.playerId } : null;
  }
}
