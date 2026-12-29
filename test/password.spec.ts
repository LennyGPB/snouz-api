import { PASSWORD, World } from './world.js';

let w: World;
beforeAll(async () => void (w = await World.create()));
afterAll(() => w.close());
const login = (email: string, password: string) => w.http.post('/auth/password/login').send({ email, password });
const join = (body: object) => w.http.post('/auth/password/signup').send({ email: 'neuf@exemple.test', password: PASSWORD, birthDate: '2000-05-05', lang: 'fr', ...body });

describe('e-mail et mot de passe', () => {
  it('inscription, puis reconnexion, sans tenir compte des majuscules de l’adresse', async () => {
    const s = (await join({ email: 'Lea@Exemple.test' }).expect(201)).body;
    expect(s).toMatchObject({ status: 'session', hasName: false, gift: 200 });
    const again = (await login('lea@exemple.test', PASSWORD).expect(200)).body;
    await w.http.get('/home').set('authorization', `Bearer ${again.accessToken}`).expect(200);
  });

  it('même refus pour un mauvais mot de passe, une adresse inconnue et un compte sans mot de passe', async () => {
    const p = await w.player();
    await w.db.player.create({ data: { email: 'sans@exemple.test', birthDate: new Date('2000-01-01'), friendCode: 'SANS-AAAA' } });
    for (const email of [p.email, 'personne@exemple.test', 'sans@exemple.test']) {
      const r = await login(email, 'pas le bon').expect(401);
      expect(r.body).toEqual({ code: 'BAD_LOGIN' });
    }
  });

  it('jamais écrit en clair, jamais renvoyé, et deux fois le même donne deux empreintes', async () => {
    const [a, b] = [await w.player(), await w.player()];
    const rows = await w.db.player.findMany({ where: { email: { in: [a.email, b.email] } } });
    expect(rows[0].passwordHash).toMatch(/^s1\./);
    expect(JSON.stringify(rows)).not.toContain(PASSWORD);
    expect(rows[0].passwordHash).not.toBe(rows[1].passwordHash);
    expect(JSON.stringify((await a.get('/home')).body)).not.toContain('passwordHash');
  });

  it('refuse une adresse prise, un mot de passe trop court, une fausse adresse, un champ en trop', async () => {
    const p = await w.player();
    expect((await join({ email: p.email, password: 'un autre mot' }).expect(409)).body.code).toBe('ACCOUNT_EXISTS');
    await login(p.email, PASSWORD).expect(200);
    for (const bad of [{ password: 'court' }, { password: 'x'.repeat(129) }, { email: 'pas-une-adresse' }, { role: 'ADMIN' }]) await join(bad).expect(400);
  });

  it('moins de 13 ans : aucun compte', async () => {
    const birthDate = `${w.now().getUTCFullYear() - 8}-01-01`;
    expect((await join({ email: 'petit@exemple.test', birthDate }).expect(403)).body.code).toBe('UNDER_AGE');
    expect(await w.db.player.count({ where: { email: 'petit@exemple.test' } })).toBe(0);
  });

  it('deux inscriptions en même temps : un seul compte', async () => {
    const res = await Promise.all([1, 2].map(() => join({ email: 'jumeau@exemple.test' })));
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('un compte suspendu n’entre pas', async () => {
    const p = await w.player();
    await w.db.player.update({ where: { id: p.id }, data: { bannedAt: w.now() } });
    expect((await login(p.email, PASSWORD).expect(403)).body.code).toBe('BANNED');
  });

  it('le code par e-mail est coupé par défaut, et les deux ne marchent jamais ensemble', async () => {
    const p = await w.player();
    for (const [url, body] of [
      ['start', { lang: 'fr' }],
      ['verify', { code: '123456' }],
    ] as const)
      expect(
        (
          await w.http
            .post(`/auth/email/${url}`)
            .send({ email: p.email, ...body })
            .expect(403)
        ).body.code,
      ).toBe('FEATURE_OFF');
    await w.set('features', { emailCode: true });
    await login(p.email, PASSWORD).expect(403);
    await join({}).expect(403);
    await w.set('features', {});
  });

  it('trop d’essais : bloqué, même avec le bon', async () => {
    const p = await w.player();
    let last = 0;
    for (let i = 0; i < 25 && last !== 429; i++) last = (await login(p.email, 'pas le bon')).status;
    expect(last).toBe(429);
    await login(p.email, PASSWORD).expect(429);
  });
});
