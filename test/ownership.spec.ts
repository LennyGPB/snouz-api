import { ModulesContainer, Reflector } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { World, type Joueur } from './world.js';

/** Pour chaque route qui vise une ressource : un autre joueur ne peut ni la voir, ni y toucher. */
let w: World;
let alice: Joueur, bob: Joueur, eve: Joueur;
beforeAll(async () => {
  w = await World.create();
  alice = await w.player('Alice', { playDays: 3, drops: 2000 });
  bob = await w.player('Bob', { playDays: 3, drops: 2000 });
  eve = await w.player('Eve', { playDays: 3, drops: 2000 });
  await w.befriend(alice, bob);
});
afterAll(async () => {
  await w.checkLedger();
  await w.close();
});

async function listed() {
  const c = await w.give(alice, 'pimou');
  return { copyId: c.id, id: (await alice.post('/market', { copyId: c.id, price: 100 })).body.id as string };
}

describe('Eve ne peut pas', () => {
  it('POST /copies/:id/release : relâcher le blob d’Alice', async () => {
    const [c] = [await w.give(alice, 'moka'), await w.give(alice, 'moka')];
    await eve.post(`/copies/${c.id}/release`).expect(404);
    expect((await w.db.copy.findUniqueOrThrow({ where: { id: c.id } })).ownerId).toBe(alice.id);
  });

  it('GET /collection/:blobId : voir la fiche des blobs d’Alice', async () => {
    await w.give(alice, 'tempo');
    await eve.get('/collection/tempo').expect(404);
  });

  it('POST /market : vendre le blob d’Alice', async () => {
    const c = await w.give(alice, 'moka');
    await eve.post('/market', { copyId: c.id, price: 100 }).expect(404);
  });

  it('DELETE /market/:id : retirer l’annonce d’Alice', async () => {
    const l = await listed();
    await eve.del(`/market/${l.id}`).expect(409);
    expect((await w.db.listing.findUniqueOrThrow({ where: { id: l.id } })).status).toBe('ACTIVE');
  });

  it('POST /market/:id/claim : prendre les gouttes d’Alice', async () => {
    const l = await listed();
    await bob.post(`/market/${l.id}/buy`).expect(200);
    const avant = await eve.drops();
    await eve.post(`/market/${l.id}/claim`).expect(409);
    await bob.post(`/market/${l.id}/claim`).expect(409);
    expect(await eve.drops()).toBe(avant);
  });

  it('GET /market/sales : voir les ventes d’Alice', async () => {
    await listed();
    expect((await eve.get('/market/sales')).body).toEqual({ active: [], sold: [] });
  });

  it('POST /friends/:id/visit : entrer chez Alice sans être son amie', async () => {
    expect((await eve.post(`/friends/${alice.id}/visit`).expect(403)).body.code).toBe('NOT_FRIENDS');
    expect((await eve.get('/home')).body.bubble.second).toBe('locked');
    await eve.post(`/friends/${eve.id}/visit`).expect(403);
  });

  it('POST /trades : proposer un échange à une inconnue, ou avec un blob qui n’est pas à elle', async () => {
    const [ca, cb, ce] = [await w.give(alice, 'soko'), await w.give(bob, 'vuh'), await w.give(eve, 'vuh')];
    await eve.post('/trades', { friendId: alice.id, offeredCopyId: ce.id, wantedCopyId: ca.id }).expect(403);
    await alice.post('/trades', { friendId: bob.id, offeredCopyId: ce.id, wantedCopyId: cb.id }).expect(409);
    await alice.post('/trades', { friendId: bob.id, offeredCopyId: ca.id, wantedCopyId: ce.id }).expect(409);
  });

  it('POST /trades/:id/accept et /refuse, DELETE /trades/:id : répondre ou annuler à la place des autres', async () => {
    const [ca, cb] = [await w.give(alice, 'soko'), await w.give(bob, 'vuh')];
    const t = (await alice.post('/trades', { friendId: bob.id, offeredCopyId: ca.id, wantedCopyId: cb.id }).expect(201)).body;
    for (const p of [eve, alice]) {
      await p.post(`/trades/${t.id}/accept`).expect(409);
      await p.post(`/trades/${t.id}/refuse`).expect(409);
    }
    for (const p of [eve, bob]) await p.del(`/trades/${t.id}`).expect(409);
    expect((await eve.get('/trades')).body.items).toHaveLength(0);
    expect((await w.db.trade.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('PENDING');
  });

  it('DELETE /friends/:id et /players/:id/block : défaire l’amitié ou le blocage des autres', async () => {
    await eve.del(`/friends/${bob.id}`).expect(204);
    expect(await w.db.friendship.count()).toBe(1);
    const [x, y] = [await w.player('Xav'), await w.player('Yann')];
    await w.befriend(x, y);
    await x.post(`/players/${y.id}/block`).expect(204);
    await y.del(`/players/${x.id}/block`).expect(204);
    await eve.del(`/players/${y.id}/block`).expect(204);
    expect(await w.db.block.count({ where: { blockerId: x.id } })).toBe(1);
    expect((await y.get('/blocks')).body.items).toHaveLength(0);
    expect((await y.post('/friends', { code: x.code }).expect(404)).body.code).toBe('CODE_UNKNOWN');
  });

  it('POST /players/:id/block et /report : viser quelqu’un jamais croisé', async () => {
    await eve.post(`/players/${alice.id}/block`).expect(404);
    await eve.post(`/players/${alice.id}/report`, { reason: 'NAME' }).expect(404);
    expect(await w.db.report.count()).toBe(0);
  });

  it('DELETE /notices et /notices/:id : avaler les notifications d’Alice', async () => {
    await bob.post(`/friends/${alice.id}/visit`);
    const [n] = (await alice.get('/notices')).body.items;
    await eve.del(`/notices/${n.id}`).expect(204);
    await eve.del('/notices').expect(204);
    expect((await alice.get('/notices')).body.items.some((x: { id: string }) => x.id === n.id)).toBe(true);
  });

  it('PATCH /me : mettre en avant un blob qu’elle n’a pas, ou changer son solde', async () => {
    await eve.patch('/me', { avatarBlobId: 'zero' }).expect(404);
    for (const champ of [{ drops: 9999 }, { role: 'ADMIN' }, { playDays: 9 }, { bannedAt: null }]) await eve.patch('/me', champ).expect(400);
  });

  it('DELETE /me/devices : couper le téléphone d’Alice', async () => {
    const token = 'ExponentPushToken[abcdefghijklmnop]';
    await alice.post('/me/devices', { token, platform: 'ios' }).expect(204);
    await eve.del('/me/devices', { token }).expect(204);
    expect(await w.db.deviceToken.count({ where: { playerId: alice.id } })).toBe(1);
  });

  it('GET /auctions/:id : voir une enchère encore coupée', async () => {
    const e = await w.auction({ enabled: false });
    await eve.get(`/auctions/${e.id}`).expect(409);
    await eve.post(`/auctions/${e.id}/bid`, { amount: 500 }).expect(409);
  });

  it('réutiliser la clé d’Alice pour lire sa réponse', async () => {
    const key = randomUUID();
    const [a, b] = [await w.give(alice, 'babou'), await w.give(eve, 'babou')];
    await w.give(alice, 'babou');
    await alice.post(`/copies/${a.id}/release`, undefined, key).expect(200);
    expect((await eve.post(`/copies/${b.id}/release`, undefined, key).expect(409)).body.code).toBe('LAST_ONE');
    // Et une clé ne change pas d'action.
    await alice.post('/market', { copyId: a.id, price: 100 }, key).expect(400);
  });
});

describe('toutes les routes', () => {
  it('sans jeton, tout est fermé sauf la liste connue', async () => {
    const ouvertes = new Set<string>();
    const reflector = new Reflector();
    const controllers = [...w.app.get(ModulesContainer).values()].flatMap((m) => [...m.controllers.values()]);
    expect(controllers.length).toBeGreaterThan(6);
    for (const { instance, metatype } of controllers) {
      const base = `/${reflector.get<string>('path', metatype!)}`.replace(/\/+$/, '');
      const proto = Object.getPrototypeOf(instance) as Record<string, () => unknown>;
      for (const nom of Object.getOwnPropertyNames(proto)) {
        const chemin = Reflect.getMetadata('path', proto[nom]) as string | undefined;
        const methode = Reflect.getMetadata('method', proto[nom]) as number | undefined;
        if (chemin === undefined || methode === undefined || base === '/admin') continue;
        const url = `${base}/${chemin}`.replace(/\/+/g, '/').replace(/:\w+/g, randomUUID());
        const verbe = (['get', 'post', 'put', 'delete', 'patch'] as const)[methode] as 'get';
        const r = await w.http[verbe](url);
        if (r.status !== 401) ouvertes.add(chemin);
        else expect(r.body).toEqual({ code: 'UNAUTHENTICATED' });
      }
    }
    expect([...ouvertes].sort()).toEqual(['auth/email/start', 'auth/email/verify', 'auth/oauth', 'auth/password/login', 'auth/password/signup', 'auth/refresh', 'auth/signup', 'catalog', 'health']);
  });

  it('en-têtes, CORS, taille et erreurs muettes', async () => {
    const r = await w.http.get('/health').set('origin', 'https://mechant.test').expect(200);
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['access-control-allow-origin']).not.toBe('https://mechant.test');
    expect((await w.http.post('/auth/email/start').send({ email: 'x'.repeat(40_000), lang: 'fr' })).status).toBe(413);
    const casse = await w.http.post('/auth/email/start').set('content-type', 'application/json').send('{"email":');
    expect([casse.status, casse.body]).toEqual([400, { code: 'BAD_REQUEST' }]);
    expect((await w.http.get('/nulle/part')).body).toEqual({ code: 'NOT_FOUND' });
    expect((await alice.get('/collection/..%2f..%2fetc')).body).toEqual({ code: 'BAD_REQUEST' });
  });

  it('limite le code ami à 10 essais', async () => {
    const p = await w.player('Force');
    const res = [];
    for (let i = 0; i < 11; i++) res.push((await p.post('/friends', { code: 'ALICE-ZZZZ' })).status);
    expect(res).toEqual([...Array<number>(10).fill(404), 429]);
  });
});
