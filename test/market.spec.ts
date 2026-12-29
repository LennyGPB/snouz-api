import { World, type Joueur } from './world.js';

let w: World;
beforeAll(async () => void (w = await World.create()));
afterAll(async () => {
  await w.checkLedger();
  await w.close();
});
const vendeur = (name = 'Vendeur') => w.player(name, { playDays: 3 });
const acheteur = (name = 'Acheteur', drops = 1000) => w.player(name, { playDays: 3, drops });
async function annonce(p: Joueur, blobId = 'pimou', price = 100) {
  const copy = await w.give(p, blobId);
  return { copy, id: (await p.post('/market', { copyId: copy.id, price }).expect(201)).body.id as string };
}
const code = (r: { body: { code?: string } }) => r.body.code;

describe('Marché', () => {
  it('reste fermé pendant les 3 premiers jours, partout', async () => {
    const p = await w.player('Neuf', { playDays: 2 });
    const c = await w.give(p, 'pimou');
    const a = await annonce(await vendeur());
    for (const r of [await p.get('/market'), await p.post('/market', { copyId: c.id, price: 50 }), await p.post(`/market/${a.id}/buy`)]) {
      expect([r.status, code(r)]).toEqual([403, 'MARKET_CLOSED']);
    }
  });

  it('acheter : le blob change de bocal, le vendeur récupère le prix une seule fois', async () => {
    const [v, a] = [await vendeur(), await acheteur()];
    const l = await annonce(v, 'minwi', 380);
    const r = (await a.post(`/market/${l.id}/buy`).expect(200)).body;
    expect(r).toMatchObject({ drops: 820, isNew: true, copy: { id: l.copy.id } });
    expect(r.avis).toBeUndefined();
    expect(await v.drops()).toBe(200);
    expect((await v.get('/market/sales')).body.sold).toMatchObject([{ price: 380, buyer: 'Acheteur', claimed: false }]);
    const claims = await Promise.all([1, 2, 3].map(() => v.post(`/market/${l.id}/claim`)));
    expect(claims.map((c) => c.status).sort()).toEqual([200, 409, 409]);
    expect(await v.drops()).toBe(580);
    expect((await v.get('/notices')).body.items[0]).toMatchObject({ type: 'SALE', data: { name: 'Acheteur', drops: 380 } });
  });

  it('cinq acheteurs en même temps : un seul gagne, les autres ne paient rien', async () => {
    const l = await annonce(await vendeur());
    const tous = await Promise.all(Array.from({ length: 5 }, (_, i) => acheteur(`Ach${i}`)));
    const res = await Promise.all(tous.map((p) => p.post(`/market/${l.id}/buy`)));
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    expect(res.filter((r) => code(r) === 'LISTING_GONE')).toHaveLength(4);
    expect((await Promise.all(tous.map((p) => p.drops()))).sort()).toEqual([1100, 1200, 1200, 1200, 1200]);
  });

  it('retirer et acheter en même temps : un seul des deux passe', async () => {
    for (let i = 0; i < 5; i++) {
      const [v, a] = [await vendeur(), await acheteur()];
      const l = await annonce(v);
      const [x, y] = await Promise.all([v.del(`/market/${l.id}`), a.post(`/market/${l.id}/buy`)]);
      expect([x.status === 204, y.status === 200].filter(Boolean)).toHaveLength(1);
    }
  });

  it('pas assez de gouttes, son propre blob, prix hors limites, deux annonces', async () => {
    const [v, pauvre] = [await vendeur(), await acheteur('Pauvre', 0)];
    const l = await annonce(v, 'pimou', 5000);
    expect(code(await pauvre.post(`/market/${l.id}/buy`).expect(409))).toBe('NOT_ENOUGH_DROPS');
    expect(await w.db.listing.count({ where: { id: l.id, status: 'ACTIVE' } })).toBe(1);
    expect(code(await v.post(`/market/${l.id}/buy`).expect(409))).toBe('OWN_LISTING');
    expect(code(await v.post('/market', { copyId: l.copy.id, price: 50 }).expect(409))).toBe('ALREADY_LISTED');
    const c = await w.give(v, 'pimou');
    for (const price of [9, 50_001]) expect(code(await v.post('/market', { copyId: c.id, price }).expect(422))).toBe('PRICE_REFUSED');
    for (const price of [-5, 1.5, '100', null]) await v.post('/market', { copyId: c.id, price }).expect(400);
    const deux = await Promise.all([1, 2].map(() => v.post('/market', { copyId: c.id, price: 50 })));
    expect(deux.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('un blob en vente ne peut pas être relâché', async () => {
    const v = await vendeur();
    await w.give(v, 'pimou');
    const l = await annonce(v);
    expect(code(await v.post(`/copies/${l.copy.id}/release`).expect(409))).toBe('ALREADY_LISTED');
  });

  it('filtre par rareté, pagine sans trou ni doublon, cache les siens et les bloqués', async () => {
    const [v, a] = [await vendeur(), await acheteur()];
    for (let i = 0; i < 15; i++) await annonce(v, 'kling', 100 + i);
    await annonce(a, 'kling');
    const vus: string[] = [];
    let cursor: string | null = null;
    do {
      const r: { items: { id: string; blobId: string }[]; next: string | null } = (await a.get(`/market?filter=TOP${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`).expect(200)).body;
      vus.push(...r.items.map((x) => x.id));
      expect(r.items.every((x) => x.blobId === 'kling')).toBe(true);
      cursor = r.next;
    } while (cursor);
    expect(new Set(vus).size).toBe(15);
    expect(vus).toHaveLength(15);
    await a.get('/market?filter=TOUT').expect(400);
    await a.get("/market?cursor=x' OR 1=1").expect(400);
    await w.befriend(a, v);
    await v.post(`/players/${a.id}/block`).expect(204);
    expect((await a.get('/market?filter=TOP')).body.items).toHaveLength(0);
    expect(code(await a.post(`/market/${vus[0]}/buy`).expect(409))).toBe('LISTING_GONE');
  });
});

describe('échanges', () => {
  async function duo() {
    const [a, b] = [await w.player('Ana'), await w.player('Bob')];
    await w.befriend(a, b);
    const [ca, cb] = [await w.give(a, 'soko'), await w.give(b, 'minwi')];
    const propose = () => a.post('/trades', { friendId: b.id, offeredCopyId: ca.id, wantedCopyId: cb.id });
    return { a, b, ca, cb, propose };
  }

  it('accepté : les blobs se croisent et chacun gagne sa 2e bulle', async () => {
    const { a, b, ca, cb, propose } = await duo();
    const t = (await propose().expect(201)).body;
    expect(code(await propose().expect(409))).toBe('ALREADY_PROPOSED');
    expect((await b.get('/trades')).body.items).toMatchObject([{ id: t.id, from: { name: 'Ana' }, offered: { id: ca.id }, wanted: { id: cb.id } }]);
    const res = await Promise.all([1, 2, 3].map(() => b.post(`/trades/${t.id}/accept`)));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(res.find((r) => r.status === 200)!.body).toMatchObject({ got: { id: ca.id }, gave: { id: cb.id }, earned: true });
    expect((await w.db.copy.findUniqueOrThrow({ where: { id: ca.id } })).ownerId).toBe(b.id);
    expect((await w.db.copy.findUniqueOrThrow({ where: { id: cb.id } })).ownerId).toBe(a.id);
    for (const p of [a, b]) expect((await p.get('/home')).body.bubble.second).toBe('ready');
  });

  it('accepté pendant une mise en vente : jamais les deux', async () => {
    for (let i = 0; i < 6; i++) {
      const { a, b, ca, propose } = await duo();
      await w.db.player.update({ where: { id: a.id }, data: { playDays: 3 } });
      const t = (await propose().expect(201)).body;
      const [vente, echange] = await Promise.all([a.post('/market', { copyId: ca.id, price: 50 }), b.post(`/trades/${t.id}/accept`)]);
      expect([vente.status === 201, echange.status === 200].filter(Boolean)).toHaveLength(1);
      const actives = await w.db.listing.count({ where: { copyId: ca.id, status: 'ACTIVE' } });
      const owner = (await w.db.copy.findUniqueOrThrow({ where: { id: ca.id } })).ownerId;
      expect(actives ? owner === a.id : owner === b.id).toBe(true);
    }
  });

  it('le même blob promis à deux amis ne part qu’une fois', async () => {
    const { a, b, ca, propose } = await duo();
    const c = await w.player('Cléo');
    await w.befriend(a, c);
    const cc = await w.give(c, 'vuh');
    const t1 = (await propose().expect(201)).body;
    const t2 = (await a.post('/trades', { friendId: c.id, offeredCopyId: ca.id, wantedCopyId: cc.id }).expect(201)).body;
    const res = await Promise.all([b.post(`/trades/${t1.id}/accept`), c.post(`/trades/${t2.id}/accept`)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('refusé, expiré, ou plus amis : plus rien à accepter', async () => {
    const un = await duo();
    const t1 = (await un.propose()).body;
    await un.b.post(`/trades/${t1.id}/refuse`).expect(204);
    await un.b.post(`/trades/${t1.id}/accept`).expect(409);
    const annule = (await un.propose().expect(201)).body;
    expect((await un.a.post(`/friends/${un.b.id}/visit`).expect(200)).body.proposed).toEqual([{ id: annule.id, wantedId: un.cb.id, blobId: un.ca.blobId }]);
    await un.a.del(`/trades/${annule.id}`).expect(204);
    await un.b.post(`/trades/${annule.id}/accept`).expect(409);
    expect((await un.a.post(`/friends/${un.b.id}/visit`).expect(200)).body.proposed).toEqual([]);
    const deux = await duo();
    const t2 = (await deux.propose()).body;
    await deux.a.del(`/friends/${deux.b.id}`).expect(204);
    await deux.b.post(`/trades/${t2.id}/accept`).expect(409);
    expect(code(await deux.propose().expect(403))).toBe('NOT_FRIENDS');
    const trois = await duo();
    const t3 = (await trois.propose()).body;
    await w.db.trade.update({ where: { id: t3.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await trois.b.get('/trades')).body.items).toHaveLength(0);
    await trois.b.post(`/trades/${t3.id}/accept`).expect(409);
    await trois.propose().expect(201);
  });

  it('10 propositions par jour, pas plus', async () => {
    const { a, b, cb } = await duo();
    for (let i = 0; i < 10; i++) {
      const c = await w.give(a, 'moka');
      await w.db.trade.create({ data: { fromId: a.id, toId: b.id, offeredId: c.id, wantedId: cb.id, expiresAt: new Date(Date.now() + 1e6) } });
    }
    const c = await w.give(a, 'moka');
    expect(code(await a.post('/trades', { friendId: b.id, offeredCopyId: c.id, wantedCopyId: cb.id }).expect(429))).toBe('TRADE_LIMIT');
  });
});
