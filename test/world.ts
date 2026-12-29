import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Mail } from '../src/accounts/mail.js';
import { AppModule } from '../src/app.module.js';
import { setup } from '../src/app.setup.js';
import { Catalog } from '../src/catalog/catalog.service.js';
import { DEFAULTS, type SettingKey, type Settings } from '../src/catalog/settings.js';
import { Clock } from '../src/common/clock.js';
import { Db } from '../src/db/db.service.js';
import { hatch, moveDrops } from '../src/db/ledger.js';
import type { Origin } from '../src/generated/prisma/client.js';
import { seedBase } from '../src/seed/seed.js';

let nth = 0;
export const PASSWORD = 'motdepasse1';

/** L'API en vrai, sur une vraie base, avec une horloge qu'on avance à la main. */
export class World {
  offset = 0;
  private constructor(
    readonly app: NestExpressApplication,
    readonly db: Db,
    readonly port: number,
  ) {}

  static async create() {
    const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, forceCloseConnections: true, logger: process.env.DEBUG_API ? undefined : false });
    const db = app.get(Db);
    await seedBase(db);
    setup(app);
    await app.listen(0, '127.0.0.1');
    const world = new World(app, db, (app.getHttpServer().address() as { port: number }).port);
    app.get(Clock).now = () => new Date(Date.now() + world.offset);
    return world;
  }

  get http() {
    return request(this.app.getHttpServer());
  }

  close() {
    return this.app.close();
  }

  now() {
    return new Date(Date.now() + this.offset);
  }

  advance(ms: number) {
    this.offset += ms;
  }

  async set<K extends SettingKey>(key: K, value: Partial<Settings[K]>) {
    const full = { ...DEFAULTS[key], ...value };
    await this.db.setting.upsert({ where: { key }, create: { key, value: full }, update: { value: full } });
    this.app.get(Catalog).reload();
  }

  async codeFor(email: string) {
    await this.http.post('/auth/email/start').send({ email, lang: 'fr' }).expect(200);
    return Mail.codes.get(email)!;
  }

  private async signup(email: string) {
    const rest = { birthDate: '2000-05-05', lang: 'fr' };
    if (!(await this.app.get(Catalog).emailCodeOn()))
      return this.http
        .post('/auth/password/signup')
        .send({ email, password: PASSWORD, ...rest })
        .expect(201);
    const enter = await this.http
      .post('/auth/email/verify')
      .send({ email, code: await this.codeFor(email) })
      .expect(200);
    return this.http
      .post('/auth/signup')
      .send({ signupToken: enter.body.signupToken, ...rest })
      .expect(201);
  }

  /** Inscription complète par les vraies routes. */
  async player(name = 'Zoé', { drops = 0, playDays = 0 } = {}) {
    const email = `j${++nth}@exemple.test`;
    const s = await this.signup(email);
    const p = new Joueur(this, email, s.body.accessToken, s.body.refreshToken);
    await p.patch('/me/name', { name }).expect(200);
    const home = await p.get('/home').expect(200);
    p.id = home.body.player.id;
    p.code = home.body.player.friendCode;
    if (drops) await this.db.tx((tx) => moveDrops(tx, p.id, drops, 'BID_REFUND'));
    if (playDays) await this.db.player.update({ where: { id: p.id }, data: { playDays } });
    return p;
  }

  async give(p: Joueur, blobId: string, origin: Origin = 'FREE') {
    return this.db.tx((tx) => hatch(tx, blobId, origin, p.id, this.now()));
  }

  async befriend(a: Joueur, b: Joueur) {
    await a.post('/friends', { code: b.code }).expect(201);
  }

  async auction(over: { blobId?: string; startsIn?: number; seconds?: number; enabled?: boolean; startPrice?: number } = {}) {
    const startsAt = new Date(this.now().getTime() + (over.startsIn ?? -1000));
    return this.db.auction.create({
      data: { blobId: over.blobId ?? 'kling', startsAt, endsAt: new Date(startsAt.getTime() + (over.seconds ?? 600) * 1000), startPrice: over.startPrice ?? 500, stepPercent: 5, enabled: over.enabled ?? true },
    });
  }

  /** L'historique doit toujours expliquer le solde, au centime près. */
  async checkLedger() {
    const faux = await this.db.$queryRaw<unknown[]>`
      SELECT p."id" FROM "Player" p LEFT JOIN "DropEntry" d ON d."playerId" = p."id"
      GROUP BY p."id" HAVING p."drops" <> COALESCE(sum(d."delta"), 0) OR p."drops" < 0`;
    expect(faux).toEqual([]);
  }
}

export class Joueur {
  id = '';
  code = '';
  constructor(
    readonly world: World,
    readonly email: string,
    public token: string,
    public refresh: string,
  ) {}

  private call(method: 'get' | 'post' | 'patch' | 'delete', url: string, body?: object, key: string = randomUUID()) {
    const r = this.world.http[method](url).set('authorization', `Bearer ${this.token}`).set('idempotency-key', key);
    return body ? r.send(body) : r;
  }
  get = (url: string) => this.call('get', url);
  post = (url: string, body?: object, key?: string) => this.call('post', url, body, key);
  patch = (url: string, body: object) => this.call('patch', url, body);
  del = (url: string, body?: object) => this.call('delete', url, body);
  drops = async () => (await this.world.db.player.findUniqueOrThrow({ where: { id: this.id } })).drops;
}
