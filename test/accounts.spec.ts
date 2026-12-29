import { hash, Tokens } from '../src/accounts/tokens.js';
import { nameIsOk } from '../src/accounts/names.js';
import { World } from './world.js';

const MIN = 60_000;
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.set('features', { emailCode: true });
});
afterAll(async () => {
  await w.checkLedger();
  await w.close();
});
const start = (email: string) => w.http.post('/auth/email/start').send({ email, lang: 'fr' });
const verify = (email: string, code: string) => w.http.post('/auth/email/verify').send({ email, code });
const refresh = (refreshToken: string) => w.http.post('/auth/refresh').send({ refreshToken });
const faux = (code: string) => (code === '000000' ? '111111' : '000000');

describe('code e-mail', () => {
  it('même réponse que l’adresse existe ou non', async () => {
    const p = await w.player();
    const [connu, inconnu] = [await start(p.email), await start('personne@exemple.test')];
    expect([connu.status, connu.body]).toEqual([inconnu.status, inconnu.body]);
  });

  it('jamais écrit en clair, ni le code ni l’adresse', async () => {
    const code = await w.codeFor('clair@exemple.test');
    const texte = JSON.stringify(await w.db.loginCode.findMany());
    expect(texte).not.toContain('clair@');
    expect(texte).not.toContain(`"${code}"`);
  });

  it('5 essais, puis même le bon code est refusé', async () => {
    const code = await w.codeFor('essais@exemple.test');
    const res = await Promise.all(Array.from({ length: 5 }, () => verify('essais@exemple.test', faux(code))));
    expect(res.every((r) => r.status === 401 && r.body.code === 'BAD_CODE')).toBe(true);
    await verify('essais@exemple.test', code).expect(401);
  });

  it('usage unique, même en deux appels simultanés', async () => {
    const code = await w.codeFor('unique@exemple.test');
    const res = await Promise.all([verify('unique@exemple.test', code), verify('unique@exemple.test', code)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it('expire après 10 minutes, et un nouveau code annule l’ancien', async () => {
    const vieux = await w.codeFor('vieux@exemple.test');
    w.advance(10 * MIN + 1000);
    await verify('vieux@exemple.test', vieux).expect(401);
    const un = await w.codeFor('vieux@exemple.test');
    const deux = await w.codeFor('vieux@exemple.test');
    if (un !== deux) await verify('vieux@exemple.test', un).expect(401);
    await verify('vieux@exemple.test', deux).expect(200);
  });

  it('limite les envois vers une même adresse', async () => {
    for (let i = 0; i < 5; i++) await start('trop@exemple.test').expect(200);
    expect((await start('trop@exemple.test').expect(429)).body.code).toBe('TOO_MANY');
  });
});

describe('inscription', () => {
  const jeton = async (email: string) => (await verify(email, await w.codeFor(email))).body.signupToken as string;
  const inscrire = (signupToken: string, birthDate: string) => w.http.post('/auth/signup').send({ signupToken, birthDate, lang: 'fr' });
  const ilYA = (years: number, days = 0) => {
    const d = w.now();
    d.setUTCFullYear(d.getUTCFullYear() - years);
    return new Date(d.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  };

  it('moins de 13 ans : aucun compte, aucune date gardée', async () => {
    const avant = await w.db.player.count();
    const birthDate = ilYA(13, 2);
    expect((await inscrire(await jeton('petit@exemple.test'), birthDate).expect(403)).body.code).toBe('UNDER_AGE');
    expect(await w.db.player.count()).toBe(avant);
    const traces = await w.db.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM "Player" WHERE "birthDate" = '${birthDate}'`);
    expect(traces).toHaveLength(0);
  });

  it('13 ans tout juste : bienvenue', async () => {
    await inscrire(await jeton('grand@exemple.test'), ilYA(13)).expect(201);
  });

  it('le même jeton en double ne crée qu’un compte et qu’un cadeau', async () => {
    const t = await jeton('double@exemple.test');
    const res = await Promise.all([1, 2, 3].map(() => inscrire(t, '2001-01-01')));
    expect(res.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await w.db.player.count({ where: { email: 'double@exemple.test' } })).toBe(1);
  });

  it('un jeton de l’app ne vaut pas un jeton d’inscription, et l’inverse', async () => {
    const p = await w.player();
    await inscrire(p.token, '2001-01-01').expect(401);
    await w.http
      .get('/home')
      .set('authorization', `Bearer ${await jeton('inv@exemple.test')}`)
      .expect(401);
  });

  it('refuse les dates impossibles et les champs inconnus', async () => {
    const t = await jeton('dates@exemple.test');
    await inscrire(t, '2001-02-30').expect(400);
    await inscrire(t, '1850-01-01').expect(400);
    await w.http.post('/auth/signup').send({ signupToken: t, birthDate: '2001-01-01', lang: 'fr', role: 'ADMIN' }).expect(400);
  });
});

describe('session', () => {
  it('le jeton de renouvellement change à chaque usage ; réutilisé, il coupe tout', async () => {
    const p = await w.player();
    const r1 = (await refresh(p.refresh).expect(200)).body;
    expect(r1.refreshToken).not.toBe(p.refresh);
    const r2 = (await refresh(r1.refreshToken).expect(200)).body;
    await refresh(p.refresh).expect(401);
    await refresh(r2.refreshToken).expect(401);
    await w.http.get('/home').set('authorization', `Bearer ${r2.accessToken}`).expect(401);
  });

  it('réponse perdue : l’ancien jeton marche encore, tant que le nouveau n’a pas servi', async () => {
    const p = await w.player();
    const lost = (await refresh(p.refresh).expect(200)).body;
    const again = (await refresh(p.refresh).expect(200)).body;
    await refresh(again.refreshToken).expect(200);
    // Le jeton perdu, s'il réapparaît, est entre de mauvaises mains.
    await refresh(lost.refreshToken).expect(401);
    await refresh(again.refreshToken).expect(401);
  });

  it('se déconnecter coupe le jeton d’accès tout de suite', async () => {
    const p = await w.player();
    await p.post('/auth/logout').expect(204);
    await p.get('/home').expect(401);
    await refresh(p.refresh).expect(401);
  });

  it('un jeton forgé ou expiré est refusé', async () => {
    const p = await w.player();
    const [h, c] = p.token.split('.');
    await w.http.get('/home').set('authorization', `Bearer ${h}.${c}.AAAA`).expect(401);
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${c}.`;
    await w.http.get('/home').set('authorization', `Bearer ${none}`).expect(401);
    expect(await w.app.get(Tokens).readAccess('')).toBeNull();
  });

  it('les secrets de session sont hachés dans la base', async () => {
    const p = await w.player();
    const key = p.refresh.split('.')[1];
    const s = await w.db.session.findMany({ where: { playerId: p.id } });
    expect(JSON.stringify(s)).not.toContain(key);
    expect(s[0].secretHash).toBe(hash(key));
  });

  it('Google, Apple et les achats sont coupés par défaut', async () => {
    const p = await w.player();
    for (const provider of ['google', 'apple']) {
      const r = await w.http
        .post('/auth/oauth')
        .send({ provider, idToken: 'x'.repeat(20), nonce: 'n'.repeat(20) })
        .expect(403);
      expect(r.body.code).toBe('FEATURE_OFF');
    }
    for (const store of ['APPLE', 'GOOGLE']) {
      expect((await p.post('/purchases', { store, productId: 'bulles.3', receipt: 'x'.repeat(50) }).expect(403)).body.code).toBe('FEATURE_OFF');
    }
    // Même allumés dans l'admin, sans clé ils restent coupés.
    await w.set('features', { purchases: true, emailCode: true });
    await p.post('/purchases', { store: 'APPLE', productId: 'bulles.3', receipt: 'x'.repeat(50) }).expect(403);
    await w.set('features', { emailCode: true });
    expect(await w.db.copy.count({ where: { origin: 'PAID' } })).toBe(0);
  });
});

describe('nom', () => {
  it.each(['Lenny', 'Inès', 'Jean-Luc', 'Monique', 'Dominique', 'Conrad', 'Cassandra', 'Kenza', 'Max 42', "D'Arc", 'Kiki', 'Titouan'])('accepte %s', (n) => expect(nameIsOk(n)).toBe(true));
  it.each(['Connard', 'c0nnard', 'fuuuck', 'F.u.c.k', 'sh1t', 'PUTE', 'Hitler', 'le con', 'n1gger', 'Encülé', 'Admin'])('refuse %s', (n) => expect(nameIsOk(n)).toBe(false));

  it('la route nettoie et refuse', async () => {
    const p = await w.player('Zoé');
    expect((await p.patch('/me/name', { name: '  Léa   B ' }).expect(200)).body.name).toBe('Léa B');
    for (const name of ['', 'a', 'x'.repeat(13), '<b>hop</b>', '😀😀', '42', 'zo\u202Ee', 'salope']) await p.patch('/me/name', { name }).expect(422);
  });

  it('le code ami garde le premier nom', async () => {
    const p = await w.player('Zoé');
    expect(p.code).toMatch(/^ZOE-[A-Z2-9]{4}$/);
    expect((await p.patch('/me/name', { name: 'Autre' })).body.friendCode).toBe(p.code);
  });
});

describe('suppression du compte', () => {
  it('efface toutes les données personnelles et libère les blobs', async () => {
    const [a, b] = [await w.player('Partant', { playDays: 3 }), await w.player('Restant', { playDays: 3, drops: 500 })];
    await w.befriend(a, b);
    await a.post(`/friends/${b.id}/visit`);
    const vendu = await w.give(a, 'moka');
    const l = (await a.post('/market', { copyId: vendu.id, price: 50 }).expect(201)).body;
    await b.post(`/market/${l.id}/buy`).expect(200);
    const encore = await w.give(a, 'pimou');
    await a.post('/market', { copyId: encore.id, price: 50 }).expect(201);
    await a.del('/me').expect(204);

    await a.get('/home').expect(401);
    const tables = await w.db.$queryRaw<{ table_name: string }[]>`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`;
    for (const { table_name } of tables) {
      const [{ n }] = await w.db.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM "${table_name}" t WHERE t::text LIKE '%${a.email}%' OR t::text LIKE '%Partant%' OR (t::text LIKE '%${a.id}%' AND '${table_name}' <> 'Notice')`,
      );
      expect([table_name, n]).toEqual([table_name, 0]);
    }
    // Son ami garde l'avis de visite, mais sans nom.
    expect((await b.get('/notices')).body.items[0].data.name).toBeNull();
    // Le blob vendu reste au Restant, avec un premier propriétaire inconnu.
    expect((await b.get('/collection/moka')).body.copies[0].owners).toMatchObject([{ me: false, name: null }, { me: true }]);
    expect((await w.db.copy.findUniqueOrThrow({ where: { id: encore.id } })).releasedAt).not.toBeNull();
    expect((await b.get('/market')).body.items).toHaveLength(0);
    await w.http.post('/auth/email/start').send({ email: a.email, lang: 'fr' }).expect(200);
  });
});
