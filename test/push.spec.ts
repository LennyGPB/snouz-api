import { env } from '../src/config/env.js';
import { Notices } from '../src/notices/notices.service.js';
import { Auctions } from '../src/auctions/auctions.service.js';
import { World, type Joueur } from './world.js';

let w: World;
type Envoi = { to: string; title: string; channelId: string; data: { type: string } };
const recus: Envoi[] = [];
let tickets: (m: Envoi) => object = () => ({ status: 'ok' });
let statut = 200;

beforeAll(async () => {
  w = await World.create();
  env.EXPO_ACCESS_TOKEN = 'jeton-de-test';
  await w.set('features', { push: true });
  vi.stubGlobal('fetch', (url: string, init: { body: string; headers: Record<string, string> }) => {
    expect(url).toBe('https://exp.host/--/api/v2/push/send');
    expect(init.headers.authorization).toBe('Bearer jeton-de-test');
    const lot = JSON.parse(init.body) as Envoi[];
    recus.push(...lot);
    return Promise.resolve(new Response(JSON.stringify({ data: lot.map(tickets) }), { status: statut }));
  });
});
beforeEach(() => {
  recus.length = 0;
  tickets = () => ({ status: 'ok' });
  statut = 200;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  env.EXPO_ACCESS_TOKEN = undefined;
  await w.close();
});

let n = 0;
async function equipe(name: string, prefs: object) {
  const p = await w.player(name);
  const token = `ExponentPushToken[telephone-${++n}xxxx]`;
  await p.patch('/me', prefs).expect(204);
  await p.post('/me/devices', { token, platform: 'android' }).expect(204);
  return { p, token };
}
const annonce = (p: Joueur, type: 'SALE' | 'VISIT' | 'AUCTION_WON') => w.app.get(Notices).announce([{ to: p.id, type, data: {} }]);
const pause = () => new Promise((ok) => setTimeout(ok, 300));

describe('notifications de téléphone', () => {
  it('dit à l’app quel écran ouvrir, dans la langue du joueur', async () => {
    const { p, token } = await equipe('Ana', { notifyTrades: true, lang: 'en' });
    annonce(p, 'SALE');
    await vi.waitFor(() => expect(recus).toHaveLength(1));
    expect(recus[0]).toMatchObject({ to: token, title: 'Your blob got sold', channelId: 'default', data: { type: 'SALE' } });
  });

  it('chaque réglage ne commande que les siennes, et une visite ne sonne jamais', async () => {
    const { p: ventes } = await equipe('Bob', { notifyTrades: true });
    const { p: encheres, token } = await equipe('Cléo', { notifyAuction: true });
    const { p: muet } = await equipe('Dan', { notifyTrades: false });
    for (const p of [ventes, encheres, muet]) annonce(p, 'VISIT');
    annonce(ventes, 'AUCTION_WON');
    annonce(encheres, 'SALE');
    annonce(muet, 'SALE');
    annonce(encheres, 'AUCTION_WON');
    await vi.waitFor(() => expect(recus).toHaveLength(1));
    await pause();
    expect(recus.map((r) => [r.to, r.data.type])).toEqual([[token, 'AUCTION_WON']]);
  });

  it('une enchère qui ouvre prévient ceux qui l’ont demandé', async () => {
    await w.db.deviceToken.deleteMany();
    const { token } = await equipe('Eva', { notifyAuction: true });
    await equipe('Fred', { notifyTrades: true });
    w.app.get(Auctions).plan(await w.auction({ startsIn: 300 }));
    await vi.waitFor(() => expect(recus.map((r) => [r.to, r.data.type])).toEqual([[token, 'AUCTION_OPEN']]), { timeout: 4000 });
  });

  it('oublie un téléphone où l’app n’est plus, garde les autres', async () => {
    const { p, token } = await equipe('Gus', { notifyTrades: true });
    tickets = () => ({ status: 'error', details: { error: 'MessageRateExceeded' } });
    annonce(p, 'SALE');
    await vi.waitFor(() => expect(recus).toHaveLength(1));
    await pause();
    expect(await w.db.deviceToken.count({ where: { token } })).toBe(1);
    tickets = () => ({ status: 'error', details: { error: 'DeviceNotRegistered' } });
    annonce(p, 'SALE');
    await vi.waitFor(async () => expect(await w.db.deviceToken.count({ where: { token } })).toBe(0));
  });

  it('Expo en panne : aucun téléphone perdu', async () => {
    const { p, token } = await equipe('Hugo', { notifyTrades: true });
    statut = 500;
    annonce(p, 'SALE');
    await vi.waitFor(() => expect(recus).toHaveLength(1));
    await pause();
    expect(await w.db.deviceToken.count({ where: { token } })).toBe(1);
  });
});
