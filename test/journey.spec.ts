import { Auctions } from '../src/auctions/auctions.service.js';
import { World } from './world.js';

const DAY = 86_400_000;
let w: World;
beforeAll(async () => void (w = await World.create()));
afterAll(() => w.close());

/** Tout le jeu, à deux, uniquement par les vraies routes. */
it('inscription, bulle, ami, échange, vente, enchère, suppression', async () => {
  const [ana, bob] = [await w.player('Ana'), await w.player('Bob')];
  await w.befriend(ana, bob);
  expect((await bob.get('/friends')).body.items).toMatchObject([{ name: 'Ana', blobs: 1 }]);

  // Trois jours de jeu : la bulle offerte, une visite, la 2e bulle.
  for (let jour = 2; jour <= 3; jour++) {
    w.advance(DAY);
    for (const [moi, lui] of [
      [ana, bob],
      [bob, ana],
    ]) {
      await moi.post('/bubbles/open').expect(201);
      expect((await moi.post(`/friends/${lui.id}/visit`).expect(200)).body.earned).toBe(true);
      await moi.post('/bubbles/open').expect(201);
    }
  }
  expect((await ana.get('/home')).body).toMatchObject({ player: { playDays: 3, drops: 240 }, counts: { copies: 5, friends: 1 } });

  // Un échange.
  const [ja, jb] = [(await ana.get('/collection')).body.jar, (await bob.get('/collection')).body.jar];
  const t = (await ana.post('/trades', { friendId: bob.id, offeredCopyId: ja[0].id, wantedCopyId: jb[0].id }).expect(201)).body;
  await bob.post(`/trades/${t.id}/accept`).expect(200);
  expect((await ana.get(`/collection/${jb[0].blobId}`)).body.copies.some((c: { id: string }) => c.id === jb[0].id)).toBe(true);
  expect((await ana.get('/home')).body.counts.swaps).toBe(1);

  // Une vente.
  const l = (await ana.post('/market', { copyId: ja[1].id, price: 150 }).expect(201)).body;
  expect((await bob.get('/market')).body.items).toMatchObject([{ id: l.id, price: 150 }]);
  await bob.post(`/market/${l.id}/buy`).expect(200);
  expect((await ana.get('/home')).body.counts.toClaim).toBe(1);
  expect((await ana.post(`/market/${l.id}/claim`).expect(200)).body.drops).toBe(390);

  // Une enchère.
  const e = await w.auction({ blobId: 'zero', startPrice: 50 });
  await bob.post(`/auctions/${e.id}/bid`, { amount: 50 }).expect(200);
  await ana.post(`/auctions/${e.id}/bid`, { amount: 300 }).expect(200);
  w.advance(601_000);
  await w.app.get(Auctions).settle(e.id);
  expect((await ana.get(`/auctions/${e.id}`)).body).toMatchObject({ state: 'over', leader: { me: true } });
  expect((await ana.get('/collection/zero')).body.count).toBe(1);
  expect(await ana.drops()).toBe(90);
  expect(await bob.drops()).toBe(90);
  await w.checkLedger();

  // Ana s'en va.
  await ana.del('/me').expect(204);
  expect((await bob.get('/friends')).body.items).toHaveLength(0);
  expect(await w.db.player.count()).toBe(1);
});

it('la santé et le catalogue ne touchent pas à la base', async () => {
  await w.http.get('/catalog').expect(200);
  const lectures = async () => {
    await w.db.$executeRaw`SELECT pg_stat_force_next_flush()`;
    const [r] = await w.db.$queryRaw<{ n: number }[]>`SELECT (xact_commit + xact_rollback)::int AS n FROM pg_stat_database WHERE datname = current_database()`;
    return r.n;
  };
  const mesure = async (work: () => Promise<unknown>) => {
    const avant = await lectures();
    await work();
    return (await lectures()) - avant;
  };
  const rien = await mesure(async () => {});
  const appels = await mesure(async () => {
    for (let i = 0; i < 30; i++) {
      await w.http.get('/health').expect(200);
      await w.http.get('/catalog').expect(200);
    }
  });
  expect(appels).toBeLessThanOrEqual(rien + 2);
});
