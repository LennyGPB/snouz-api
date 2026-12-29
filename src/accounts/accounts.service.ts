import { Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { Catalog } from '../catalog/catalog.service.js';
import { ageOn, asDate, Clock, gameDay } from '../common/clock.js';
import { AppError } from '../common/errors.js';
import { Limiter } from '../common/limiter.js';
import type { Lang } from '../common/schemas.js';
import { Db, isDuplicate, type Tx } from '../db/db.service.js';
import { dropTradesOn, hatch, lockMe, moveDrops } from '../db/ledger.js';
import type { Player } from '../generated/prisma/client.js';
import { Mail } from './mail.js';
import { cleanName, friendCode } from './names.js';
import { checkPassword, hashPassword } from './passwords.js';
import { Sessions } from './sessions.service.js';
import { hash, same, Tokens, type Identity } from './tokens.js';

const CODE_MS = 600_000;
const HOUR = 3_600_000;
/** Le blob que tout le monde rencontre en premier. */
const FIRST_BLOB = 'snouz';

@Injectable()
export class Accounts {
  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly clock: Clock,
    private readonly mail: Mail,
    private readonly tokens: Tokens,
    private readonly sessions: Sessions,
    private readonly limiter: Limiter,
  ) {}

  /** Toujours la même réponse, que l'adresse ait un compte ou non. */
  async sendCode(email: string, lang: Lang) {
    if (!(await this.catalog.emailCodeOn())) throw new AppError('FEATURE_OFF');
    const emailHash = hash(email);
    this.limiter.hit(`code:${emailHash}`, 5, HOUR);
    const now = this.clock.now();
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    await this.db.tx(async (tx) => {
      // Un seul code valable à la fois.
      await tx.loginCode.updateMany({ where: { emailHash, usedAt: null }, data: { usedAt: now } });
      await tx.loginCode.create({ data: { emailHash, codeHash: hash(`${emailHash}:${code}`), expiresAt: new Date(now.getTime() + CODE_MS), createdAt: now } });
    });
    this.mail.sendCode(email, code, lang);
    return { ok: true };
  }

  async checkCode(email: string, code: string) {
    if (!(await this.catalog.emailCodeOn())) throw new AppError('FEATURE_OFF');
    const emailHash = hash(email);
    this.limiter.hit(`essai:${emailHash}`, 15, HOUR);
    const now = this.clock.now();
    // L'essai est compté avant la comparaison, en une seule requête : impossible d'en tenter deux à la fois.
    const [row] = await this.db.$queryRaw<{ id: string; codeHash: string }[]>`
      UPDATE "LoginCode" SET "attempts" = "attempts" + 1
      WHERE "id" = (SELECT "id" FROM "LoginCode" WHERE "emailHash" = ${emailHash} ORDER BY "createdAt" DESC LIMIT 1)
        AND "usedAt" IS NULL AND "expiresAt" > ${now} AND "attempts" < 5
      RETURNING "id", "codeHash"`;
    if (!row || !same(row.codeHash, hash(`${emailHash}:${code}`))) throw new AppError('BAD_CODE');
    const used = await this.db.loginCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
    if (!used.count) throw new AppError('BAD_CODE');
  }

  /** Même refus pour une adresse inconnue et pour un mauvais mot de passe. */
  async checkLogin(email: string, password: string) {
    if (await this.catalog.emailCodeOn()) throw new AppError('FEATURE_OFF');
    this.limiter.hit(`passe:${hash(email)}`, 20, HOUR);
    const player = await this.db.player.findUnique({ where: { email }, select: { passwordHash: true } });
    if (!(await checkPassword(password, player?.passwordHash))) throw new AppError('BAD_LOGIN');
  }

  async login(email: string, password: string) {
    await this.checkLogin(email, password);
    return this.enter({ email });
  }

  /** L'adresse n'est pas vérifiée pour le moment. */
  async signupWithPassword(email: string, password: string, birthDate: string, lang: Lang) {
    if (await this.catalog.emailCodeOn()) throw new AppError('FEATURE_OFF');
    await this.checkAge(birthDate);
    return this.create({ email, passwordHash: await hashPassword(password) }, birthDate, lang);
  }

  /** Compte connu : on ouvre une session. Sinon, on demande la date de naissance. */
  async enter(identity: Identity) {
    const player = await this.find(identity);
    if (!player) return { status: 'signup' as const, signupToken: await this.tokens.signup(identity) };
    if (player.bannedAt) throw new AppError('BANNED');
    return { status: 'session' as const, hasName: !!player.name, ...(await this.sessions.tokensFor(player.id)) };
  }

  private find(identity: Identity) {
    const [[champ, valeur]] = Object.entries(identity).filter(([, v]) => v) as [[keyof Identity, string]];
    return this.db.player.findFirst({ where: { [champ]: valeur } });
  }

  async signup(signupToken: string, birthDate: string, lang: Lang) {
    const identity = await this.tokens.readSignup(signupToken);
    if (!identity) throw new AppError('UNAUTHENTICATED');
    await this.checkAge(birthDate);
    return this.create(identity, birthDate, lang);
  }

  /** Trop jeune : on sort avant toute écriture. Ni compte, ni date. */
  private async checkAge(birthDate: string) {
    const age = ageOn(birthDate, gameDay(this.clock.now(), 0));
    if (age > 120 || age < 0) throw new AppError('BAD_REQUEST');
    if (age < (await this.catalog.settings()).limits.minAge) throw new AppError('UNDER_AGE');
  }

  private async create(identity: Identity & { passwordHash?: string }, birthDate: string, lang: Lang) {
    const { gains, limits } = await this.catalog.settings();
    const now = this.clock.now();
    const day = gameDay(now, limits.resetHour);
    try {
      return await this.db.tx(async (tx) => {
        const player = await tx.player.create({
          data: { ...identity, birthDate: asDate(birthDate), lang, friendCode: await this.newCode(tx, null), playDays: 1, lastPlayDay: asDate(day), createdAt: now },
        });
        await moveDrops(tx, player.id, gains.signup, 'SIGNUP', 'signup');
        const copy = await hatch(tx, FIRST_BLOB, 'FREE', player.id, now);
        await tx.draw.create({ data: { playerId: player.id, copyId: copy.id, kind: 'DAILY', day: asDate(day), createdAt: now } });
        return { status: 'session' as const, hasName: false, gift: gains.signup, ...(await this.sessions.tokensFor(player.id, tx)) };
      });
    } catch (e) {
      if (isDuplicate(e)) throw new AppError('ACCOUNT_EXISTS');
      throw e;
    }
  }

  private async newCode(tx: Tx, name: string | null) {
    for (;;) {
      const code = friendCode(name);
      if (!(await tx.player.count({ where: { friendCode: code } }))) return code;
    }
  }

  async rename(playerId: string, raw: string) {
    const name = cleanName(raw);
    return this.db.tx(async (tx) => {
      const me = await lockMe(tx, playerId);
      // Le code prend le nom la première fois, puis ne bouge plus : il a déjà été donné.
      const code = me.name === null ? await this.newCode(tx, name) : me.friendCode;
      await tx.player.update({ where: { id: playerId }, data: { name, friendCode: code } });
      return { name, friendCode: code };
    });
  }

  /** Efface le compte et tout ce qui dit qui il était. Ses blobs repartent dans la nature. */
  async remove(playerId: string) {
    const now = this.clock.now();
    const { player, sessions } = await this.db.tx(async (tx) => {
      // Enchère d'abord, comme partout. S'il est en tête, elle repart de zéro.
      await tx.$queryRaw`SELECT "id" FROM "Auction" WHERE "leaderId" = ${playerId}::uuid AND "status" = 'PLANNED' ORDER BY "id" FOR UPDATE`;
      const player: Player = await lockMe(tx, playerId);
      await tx.auction.updateMany({ where: { leaderId: playerId, status: 'PLANNED' }, data: { leaderId: null, leadAmount: null } });
      const copies = await tx.copy.findMany({ where: { ownerId: playerId }, select: { id: true } });
      const ids = copies.map((c) => c.id);
      await dropTradesOn(tx, ids, now);
      await tx.listing.updateMany({ where: { sellerId: playerId, status: 'ACTIVE' }, data: { status: 'WITHDRAWN' } });
      await tx.copy.updateMany({ where: { ownerId: playerId }, data: { ownerId: null, releasedAt: now } });
      const sessions = await tx.session.findMany({ where: { playerId }, select: { id: true } });
      if (player.email) await tx.loginCode.deleteMany({ where: { emailHash: hash(player.email) } });
      await tx.adminLog.updateMany({ where: { target: playerId }, data: { target: null, details: {} } });
      await tx.player.delete({ where: { id: playerId } });
      return { player, sessions };
    });
    this.sessions.cut(sessions.map((s) => s.id));
    return { ok: true, name: player.name };
  }
}
