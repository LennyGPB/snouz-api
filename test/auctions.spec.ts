import WebSocket from 'ws';
import { Limiter } from '../src/common/limiter.js';
import { Auctions } from '../src/auctions/auctions.service.js';
import { World, type Joueur } from './world.js';

let w: World;
beforeAll(async () => void (w = await World.create()));
afterEach(async () => {
  await w.checkLedger();
  await w.db.auction.updateMany({ data: { status: 'CANCELLED', leaderId: null, leadAmount: null } });
});
afterAll(() => w.close());

const riche = (name: string, drops = 5000) => w.player(name, { drops });
const bid = (p: Joueur, id: string, amount: number) => p.post(`/auctions/${id}/bid`, { amount });
const lire = (id: string) => w.db.auction.findUniqueOrThrow({ where: { id } });

type Message = { type: string; drops: number; auction: { amount: number; leader: { me: boolean; name: string } } };

/** Ouvre le direct et garde les messages reçus. */
async function ecoute(p: Joueur) {
  const ws = new WebSocket(`ws://127.0.0.1:${w.port}/live`);
  const recus: Message[] = [];
  ws.on('message', (m: Buffer) => recus.push(JSON.parse(m.toString()) as Message));
  await new Promise((ok) => ws.once('open', ok));
  ws.send(JSON.stringify({ type: 'hello', token: p.token }));
  const attend = async (type: string) =>
    vi.waitFor(() => {
      const m = recus.find((x) => x.type === type);
      if (!m) throw new Error(`rien de type ${type}`);
      return m;
    });
  await attend('ready');
  return { ws, recus, attend };
}

describe('enchères', () => {
  it('dépasser rend toute la mise, tout de suite', async () => {
    const [a, b] = [await riche('Ana'), await riche('Bob')];
    const e = await w.auction();
    expect((await bid(a, e.id, 499).expect(409)).body).toMatchObject({ code: 'BID_TOO_LOW', details: { min: 500 } });
    expect((await bid(a, e.id, 500).expect(200)).body).toMatchObject({ drops: 4700, auction: { minNext: 525, leader: { me: true } } });
    expect((await bid(a, e.id, 600).expect(409)).body.code).toBe('ALREADY_LEADING');
    expect((await bid(b, e.id, 524).expect(409)).body.details.min).toBe(525);
    await bid(b, e.id, 531).expect(200);
    expect(await a.drops()).toBe(5200);
    // 531 + 5 % = 557,55, arrondi au-dessus.
    expect((await a.get('/auctions/current')).body.auction).toMatchObject({ amount: 531, minNext: 558, leader: { me: false, name: 'Bob' }, state: 'live' });
  });

  it('vingt offres en même temps : une seule en tête, aucune goutte perdue', async () => {
    const tous = await Promise.all(Array.from({ length: 5 }, (_, i) => riche(`Off${i}`)));
    const e = await w.auction();
    const res = await Promise.all(tous.flatMap((p, i) => [500, 600, 700, 800].map((m) => bid(p, e.id, m + i * 10))));
    expect(res.every((r) => [200, 409].includes(r.status))).toBe(true);
    const fin = await lire(e.id);
    const total = (await Promise.all(tous.map((p) => p.drops()))).reduce((x, y) => x + y, 0);
    expect(total).toBe(5 * 5200 - fin.leadAmount!);
  });

  it('deux offres identiques en même temps : une seule passe', async () => {
    const [a, b] = [await riche('Ana'), await riche('Bob')];
    const e = await w.auction();
    const res = await Promise.all([bid(a, e.id, 500), bid(b, e.id, 500)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('une offre dans les 15 dernières secondes remet 15 secondes', async () => {
    const a = await riche('Ana');
    const e = await w.auction({ startsIn: -590_000 });
    await bid(a, e.id, 500).expect(200);
    const reste = (await lire(e.id)).endsAt.getTime() - w.now().getTime();
    expect(reste).toBeGreaterThan(14_000);
    expect(reste).toBeLessThanOrEqual(15_000);
  });

  it('avant le début, après la fin ou coupée : aucune offre', async () => {
    const a = await riche('Ana');
    const trois = [await w.auction({ startsIn: 60_000 }), await w.auction({ startsIn: -700_000 }), await w.auction({ enabled: false })];
    for (const e of trois) expect((await bid(a, e.id, 500).expect(409)).body.code).toBe('AUCTION_GONE');
    expect(await a.drops()).toBe(5200);
  });

  it('réglée une seule fois, même avec dix fins en même temps', async () => {
    const [a, b] = [await riche('Ana'), await riche('Bob')];
    const e = await w.auction({ blobId: 'sire' });
    await bid(b, e.id, 500).expect(200);
    await bid(a, e.id, 800).expect(200);
    await w.db.auction.update({ where: { id: e.id }, data: { endsAt: w.now() } });
    const service = w.app.get(Auctions);
    const res = await Promise.all(Array.from({ length: 10 }, () => service.settle(e.id)));
    expect(res.filter(Boolean)).toHaveLength(1);
    expect(await w.db.copy.findMany({ where: { blobId: 'sire' } })).toMatchObject([{ ownerId: a.id, origin: 'AUCTION', number: 1 }]);
    expect(await a.drops()).toBe(4400);
    expect(await b.drops()).toBe(5200);
    expect((await a.get(`/auctions/${e.id}`)).body).toMatchObject({ state: 'over', leader: { me: true }, number: 1 });
    expect((await b.get(`/auctions/${e.id}`)).body).toMatchObject({ state: 'over', leader: { me: false, name: 'Ana' }, myBid: 500, copyId: null });
    expect((await b.get('/notices')).body.items[0]).toMatchObject({ type: 'AUCTION_LOST', data: { name: 'Ana', drops: 500 } });
  });

  it('API éteinte à la fin : réglée à la prochaine lecture', async () => {
    const a = await riche('Ana');
    const e = await w.auction({ blobId: 'disko' });
    await bid(a, e.id, 500).expect(200);
    w.advance(601_000);
    expect((await a.get('/home')).body.auction).toBeNull();
    expect((await lire(e.id)).status).toBe('SETTLED');
    expect(await w.db.copy.count({ where: { blobId: 'disko', ownerId: a.id } })).toBe(1);
  });

  it('la minuterie règle toute seule', async () => {
    const e = await w.auction({ seconds: 2 });
    w.app.get(Auctions).plan(e);
    await vi.waitFor(async () => expect((await lire(e.id)).status).toBe('SETTLED'), { timeout: 5000 });
  });

  it('sans offre, il ne se passe rien', async () => {
    const avant = await w.db.copy.count();
    const e = await w.auction({ startsIn: -601_000 });
    expect(await w.app.get(Auctions).settle(e.id)).toBe(true);
    expect(await w.db.copy.count()).toBe(avant);
  });

  it('en direct : les autres voient l’offre, le dépassé reçoit son solde', async () => {
    const [a, b] = [await riche('Ana'), await riche('Bob')];
    const e = await w.auction();
    const [da, db] = [await ecoute(a), await ecoute(b)];
    await bid(a, e.id, 500);
    expect((await db.attend('auction')).auction).toMatchObject({ amount: 500, leader: { name: 'Ana', me: false } });
    expect((await da.attend('auction')).auction.leader.me).toBe(true);
    await bid(b, e.id, 600);
    expect((await da.attend('drops')).drops).toBe(5200);
    expect(JSON.stringify(db.recus)).not.toContain(a.id);
    da.ws.close();
    db.ws.close();
  });
});

describe('le direct est fermé aux inconnus', () => {
  const fin = (ws: WebSocket) =>
    new Promise<number>((ok) => {
      ws.once('close', ok);
      ws.on('error', () => ok(-1));
    });
  const ouvre = async (premier: string, headers = {}) => {
    const ws = new WebSocket(`ws://127.0.0.1:${w.port}/live`, { headers });
    ws.once('open', () => ws.send(premier));
    return fin(ws);
  };
  it('jeton faux, message mal formé, autre site', async () => {
    expect(await ouvre(JSON.stringify({ type: 'hello', token: 'faux' }))).toBe(4401);
    expect(await ouvre('coucou')).toBe(4400);
    expect(await ouvre('{}', { origin: 'https://mechant.test' })).toBe(-1);
  });
  it('une seule adresse ne peut pas ouvrir des lignes sans fin', async () => {
    const fins = await Promise.all(Array.from({ length: 80 }, () => ouvre('coucou')));
    expect(fins.filter((f) => f === -1).length).toBeGreaterThan(10);
    w.app.get(Limiter)['fenetres'].clear();
  });
  it('se déconnecter ferme aussi le direct', async () => {
    const p = await w.player();
    const d = await ecoute(p);
    const ferme = fin(d.ws);
    await p.post('/auth/logout').expect(204);
    expect(await ferme).toBe(4401);
  });
});
