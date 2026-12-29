import request from 'supertest';
import { Mail } from '../src/accounts/mail.js';
import { PASSWORD, World, type Joueur } from './world.js';

let w: World;
let patron: Joueur;
let agent: ReturnType<typeof request.agent>;
let csrf = '';
const jeton = (html: string) => /name="csrf" value="([^"]+)"/.exec(html)![1];
const post = (url: string, body: object = {}) =>
  agent
    .post(url)
    .type('form')
    .send({ csrf, ...body });

beforeAll(async () => {
  w = await World.create();
  patron = await w.player('Patron');
  await w.db.player.update({ where: { id: patron.id }, data: { role: 'ADMIN' } });
  agent = request.agent(w.app.getHttpServer());
  const essai = (password: string, token: string) => agent.post('/admin/login').type('form').send({ csrf: token, email: patron.email, password });
  expect((await essai(PASSWORD, 'x')).status).toBe(403);
  const page = (await agent.get('/admin').expect(200)).text;
  const rate = await essai('pas le bon', jeton(page)).expect(200);
  expect(rate.text).toContain('mot de passe faux');
  const r = await essai(PASSWORD, jeton(rate.text));
  expect(r.status).toBe(303);
  expect(r.headers['set-cookie'][0]).toMatch(/HttpOnly.*SameSite=Strict/i);
  csrf = jeton((await agent.get('/admin/encheres').expect(200)).text);
});
afterAll(async () => {
  await w.checkLedger();
  await w.close();
});

const demain = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
const form = (over = {}) => ({ blobId: 'kling', startsAt: demain(), minutes: 10, startPrice: 500, stepPercent: 5, ...over });

describe('porte de l’admin', () => {
  it('fermée sans session, au jeton de l’app, et à un joueur normal', async () => {
    const p = await w.player();
    for (const url of ['encheres', 'signalements', 'reglages', 'journal']) {
      await w.http.get(`/admin/${url}`).expect(303).expect('location', '/admin');
      await w.http.get(`/admin/${url}`).set('authorization', `Bearer ${patron.token}`).expect(303);
      await w.http.get(`/admin/${url}`).set('cookie', `admin=${p.refresh}`).expect(303);
    }
    await w.http
      .post('/admin/encheres')
      .type('form')
      .send(form({ csrf: 'x' }))
      .expect(401);
  });

  it('sans jeton CSRF, aucune action ne passe', async () => {
    await agent
      .post('/admin/encheres')
      .type('form')
      .send(form({ csrf: 'faux' }))
      .expect(403);
    await agent.post(`/admin/joueurs/${patron.id}/bannir`).type('form').send({ csrf: '' }).expect(403);
    expect(await w.db.auction.count()).toBe(0);
  });

  it('un joueur normal, avec son bon mot de passe, voit le même refus', async () => {
    const p = await w.player();
    const a = request.agent(w.app.getHttpServer());
    const page = (await a.get('/admin')).text;
    const r = await a
      .post('/admin/login')
      .type('form')
      .send({ csrf: jeton(page), email: p.email, password: PASSWORD });
    expect(r.status).toBe(200);
    expect(r.text).toContain('mot de passe faux');
  });

  it('avec les codes par e-mail : entrée par code, même page pour tous, même après trop de demandes', async () => {
    const chef = await w.player();
    const simple = await w.player();
    await w.db.player.update({ where: { id: chef.id }, data: { role: 'ADMIN' } });
    await w.set('features', { emailCode: true });
    const a = request.agent(w.app.getHttpServer());
    let page = (await a.get('/admin')).text;
    const demande = async (email: string) => {
      const r = await a
        .post('/admin/login')
        .type('form')
        .send({ csrf: jeton(page), email });
      expect(r.status).toBe(200);
      expect(r.text).toContain('Code reçu');
      page = r.text;
    };
    await demande(simple.email);
    expect(await w.db.loginCode.count({ where: { usedAt: null } })).toBe(0);
    for (let i = 0; i < 7; i++) await demande(chef.email);
    const r = await a
      .post('/admin/login/code')
      .type('form')
      .send({ csrf: jeton(page), email: chef.email, code: Mail.codes.get(chef.email)! });
    expect(r.status).toBe(303);
    await w.set('features', {});
  });
});

describe('enchères', () => {
  it('créer, modifier, activer, désactiver avec remboursement, annuler', async () => {
    await post('/admin/encheres', form()).expect(303);
    const e = await w.db.auction.findFirstOrThrow();
    expect(e.enabled).toBe(false);
    const p = await w.player('Mise', { drops: 1000 });
    expect((await p.get('/home')).body.auction).toBeNull();
    await post(`/admin/encheres/${e.id}`, form({ blobId: 'zero', startPrice: 700 })).expect('location', '/admin/encheres');
    await post(`/admin/encheres/${e.id}/activer`).expect('location', '/admin/encheres');
    expect((await p.get('/home')).body.auction).toMatchObject({ blobId: 'zero', state: 'soon', minNext: 700 });
    await w.db.auction.update({ where: { id: e.id }, data: { startsAt: new Date(Date.now() - 1000) } });
    await p.post(`/auctions/${e.id}/bid`, { amount: 700 }).expect(200);
    await post(`/admin/encheres/${e.id}`, form()).expect('location', '/admin/encheres?erreur=1');
    await post(`/admin/encheres/${e.id}/couper`).expect('location', '/admin/encheres');
    expect(await p.drops()).toBe(1200);
    expect((await p.get('/home')).body.auction).toBeNull();
    await post(`/admin/encheres/${e.id}/annuler`).expect('location', '/admin/encheres');
    await post(`/admin/encheres/${e.id}/activer`).expect('location', '/admin/encheres?erreur=1');
  });

  it('l’heure saisie est celle de Paris', async () => {
    await post('/admin/encheres', form({ startsAt: '2027-07-10T20:00' })).expect(303);
    await post('/admin/encheres', form({ startsAt: '2028-01-10T20:00' })).expect(303);
    const dates = (await w.db.auction.findMany({ where: { startPrice: 500 }, orderBy: { startsAt: 'asc' } })).map((a) => a.startsAt.toISOString());
    expect(dates).toEqual(['2027-07-10T18:00:00.000Z', '2028-01-10T19:00:00.000Z']);
  });

  it('deux enchères ne peuvent pas être allumées à la même heure', async () => {
    await post('/admin/encheres', form({ startsAt: '2027-03-10T20:00', startPrice: 333 })).expect(303);
    await post('/admin/encheres', form({ startsAt: '2027-03-10T20:05', startPrice: 333, blobId: 'zero' })).expect(303);
    const [a, b] = await w.db.auction.findMany({ where: { startPrice: 333 } });
    await post(`/admin/encheres/${a.id}/activer`).expect('location', '/admin/encheres');
    await post(`/admin/encheres/${b.id}/activer`).expect('location', '/admin/encheres?erreur=1');
    expect(await w.db.auction.count({ where: { enabled: true, startPrice: 333 } })).toBe(1);
  });
});

describe('signalements et réglages', () => {
  it('bannir coupe tout, tout de suite', async () => {
    const [a, b] = [await w.player('Gentil'), await w.player('Vilain', { playDays: 3, drops: 900 })];
    await w.befriend(a, b);
    const c = await w.give(b, 'moka');
    await b.post('/market', { copyId: c.id, price: 50 }).expect(201);
    const e = await w.auction();
    await b.post(`/auctions/${e.id}/bid`, { amount: 500 }).expect(200);
    await a.post(`/players/${b.id}/report`, { reason: 'CHEATING' }).expect(204);
    expect((await agent.get('/admin/signalements')).text).toContain('Vilain');
    await post(`/admin/joueurs/${b.id}/bannir`).expect('location', '/admin/signalements');
    await b.get('/home').expect(401);
    await w.http.post('/auth/refresh').send({ refreshToken: b.refresh }).expect(401);
    expect((await w.http.post('/auth/password/login').send({ email: b.email, password: PASSWORD }).expect(403)).body.code).toBe('BANNED');
    expect(await b.drops()).toBe(1100);
    expect(await w.db.listing.count({ where: { sellerId: b.id, status: 'ACTIVE' } })).toBe(0);
    expect((await w.db.auction.findUniqueOrThrow({ where: { id: e.id } })).leaderId).toBeNull();
  });

  it('forcer un autre nom', async () => {
    const p = await w.player('Bof');
    await post(`/admin/joueurs/${p.id}/renommer`).expect(303);
    expect((await p.get('/home')).body.player.name).toBeNull();
    const r = (await p.patch('/me/name', { name: 'Mieux' }).expect(200)).body;
    expect(r.friendCode).toMatch(/^MIEUX-/);
  });

  it('un nom ne peut pas injecter de HTML', async () => {
    const [a, b] = [await w.player('Un'), await w.player('Deux')];
    await w.befriend(a, b);
    await w.db.player.update({ where: { id: b.id }, data: { name: '<img src=x>' } });
    await a.post(`/players/${b.id}/report`, { reason: 'NAME' });
    const page = await agent.get('/admin/signalements');
    expect(page.text).toContain('&lt;img src=x&gt;');
    expect(page.text).not.toContain('<img');
    expect(page.headers['content-security-policy']).toBe("default-src 'none';style-src 'self';form-action 'self';frame-ancestors 'none';base-uri 'none'");
  });

  it('les réglages changent tout de suite, les valeurs folles sont refusées', async () => {
    await post('/admin/reglages/chances', { COMMON: 0, RARE: 0, EPIC: 0, LEGENDARY: 100 }).expect('location', '/admin/reglages');
    const p = await w.player();
    w.advance(86_400_000);
    expect((await p.post('/bubbles/open').expect(201)).body.rarity).toBe('LEGENDARY');
    // La session admin ne dure que 12 h.
    w.advance(-86_400_000);
    for (const faux of [
      { COMMON: 50, RARE: 0, EPIC: 0, LEGENDARY: 0 },
      { COMMON: -10, RARE: 110, EPIC: 0, LEGENDARY: 0 },
      { COMMON: '', RARE: 100, EPIC: 0, LEGENDARY: 0 },
    ]) {
      await post('/admin/reglages/chances', faux).expect('location', '/admin/reglages?erreur=1');
    }
    await post('/admin/reglages/features', { market: '1', auctions: '1' }).expect('location', '/admin/reglages');
    expect((await p.get('/home')).body.catalog.features).toMatchObject({ market: true, trades: false, auctions: true });
  });

  it('les packs : prix en euros, champ vide, valeurs folles et produit en double', async () => {
    await post('/admin/packs/3', { price: '2,99', productId: 'bulles.3' }).expect('location', '/admin/reglages');
    expect(await w.db.pack.findUnique({ where: { size: 3 } })).toMatchObject({ price: 299, productId: 'bulles.3' });
    expect((await agent.get('/admin/reglages')).text).toContain('value="2.99"');
    for (const faux of [
      { price: '-1', productId: 'a' },
      { price: '0', productId: 'a' },
      { price: 'gratuit', productId: 'a' },
      { price: '1', productId: 'bulles.3' },
      { price: '1', productId: 'pas bon' },
    ])
      await post('/admin/packs/10', faux).expect('location', '/admin/reglages?erreur=1');
    await post('/admin/packs/7', { price: '1', productId: 'sept' }).expect('location', '/admin/reglages?erreur=1');
    expect(await w.db.pack.findUnique({ where: { size: 10 } })).toMatchObject({ price: null, productId: null });
    await post('/admin/packs/3', { price: '', productId: '' }).expect('location', '/admin/reglages');
    expect(await w.db.pack.findUnique({ where: { size: 3 } })).toMatchObject({ price: null, productId: null });
  });

  it('chaque action est dans le journal', async () => {
    const actions = new Set((await w.db.adminLog.findMany()).map((l) => l.action));
    for (const a of ['enchère créée', 'enchère modifiée', 'enchère activée', 'enchère désactivée', 'enchère annulée', 'joueur banni', 'nom à changer', 'réglage chances', 'réglage features', 'pack modifié'])
      expect(actions).toContain(a);
    expect((await agent.get('/admin/journal').expect(200)).text).toContain('joueur banni');
  });
});
