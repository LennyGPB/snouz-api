import { randomUUID } from 'node:crypto';
import { Catalog } from '../src/catalog/catalog.service.js';
import { World } from './world.js';

const DAY = 86_400_000;
let w: World;
beforeAll(async () => void (w = await World.create()));
afterAll(async () => {
  await w.checkLedger();
  await w.close();
});

describe('bulles', () => {
  it("l'inscription donne Snouz, 200 gouttes, et compte comme la bulle du jour", async () => {
    const p = await w.player();
    const home = (await p.get('/home')).body;
    expect(home.player.drops).toBe(200);
    expect(home.player.playDays).toBe(1);
    expect(home.bubble).toMatchObject({ first: 'opened', second: 'locked', last: { blobId: 'snouz' } });
    expect(home.catalog.blobs).toHaveLength(30);
    expect((await p.post('/bubbles/open').expect(403)).body.code).toBe('BUBBLE_LOCKED');
  });

  it('le lendemain : une bulle offerte et 20 gouttes, puis plus rien sans la gagner', async () => {
    const p = await w.player();
    w.advance(DAY);
    expect((await p.get('/home')).status).toBe(200);
    const r = (await p.post('/bubbles/open').expect(201)).body;
    expect(r).toMatchObject({ gained: 20, drops: 220, playDays: 2, bubble: { first: 'opened', second: 'locked' } });
    expect((await p.post('/bubbles/open').expect(403)).body.code).toBe('BUBBLE_LOCKED');
  });

  it('la silhouette annoncée par /home est bien celle du blob qui sort', async () => {
    for (let i = 0; i < 4; i++) {
      const p = await w.player();
      expect((await p.get('/home')).body.bubble.sleeping).toBeNull();
      w.advance(DAY);
      const { sleeping } = (await p.get('/home')).body.bubble;
      expect((await p.get('/home')).body.bubble.sleeping).toBe(sleeping);
      expect((await p.post('/bubbles/open').expect(201)).body.copy.blobId).toBe(sleeping);
    }
  });

  it('visiter un ami gagne la 2e bulle, une seule fois, sans gouttes', async () => {
    const [a, b] = [await w.player('Ana'), await w.player('Bob')];
    await w.befriend(a, b);
    expect((await a.post(`/friends/${b.id}/visit`).expect(200)).body.earned).toBe(true);
    expect((await a.post(`/friends/${b.id}/visit`).expect(200)).body.earned).toBe(false);
    const r = (await a.post('/bubbles/open').expect(201)).body;
    expect(r).toMatchObject({ gained: 0, bubble: { second: 'opened' } });
    expect((await a.post('/bubbles/open').expect(409)).body.code).toBe('NO_BUBBLE');
    const avis = (await b.get('/notices')).body.items;
    expect(avis).toHaveLength(1);
    expect(avis[0]).toMatchObject({ type: 'VISIT', data: { name: 'Ana', earned: true } });
  });

  it('dix ouvertures en même temps ne donnent qu’un blob', async () => {
    const p = await w.player();
    w.advance(DAY);
    const res = await Promise.all(Array.from({ length: 10 }, () => p.post('/bubbles/open')));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await w.db.copy.count({ where: { ownerId: p.id } })).toBe(2);
    expect(await p.drops()).toBe(220);
  });

  it('un double appui avec la même clé reçoit deux fois la même réponse', async () => {
    const p = await w.player();
    w.advance(DAY);
    const key = randomUUID();
    const [x, y] = await Promise.all([p.post('/bubbles/open', undefined, key), p.post('/bubbles/open', undefined, key)]);
    expect([x.status, y.status]).toEqual([201, 201]);
    expect(x.body.copy).toEqual(y.body.copy);
    expect(await p.drops()).toBe(220);
  });

  it('chaque exemplaire a un numéro unique, même à plusieurs', async () => {
    const joueurs = await Promise.all(Array.from({ length: 6 }, (_, i) => w.player(`Num${i}`)));
    await Promise.all(joueurs.flatMap((p) => [w.give(p, 'zero'), w.give(p, 'zero')]));
    const n = (await w.db.copy.findMany({ where: { blobId: 'zero' }, orderBy: { number: 'asc' } })).map((c) => c.number);
    expect(n).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });

  it.each(['au hasard', 'avec un ticket'])('le tirage respecte les chances sur 200 000 essais, %s', async (mode) => {
    const catalog = w.app.get(Catalog);
    const N = 200_000;
    const rarete: Record<string, number> = {};
    const blob: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const b = await catalog.drawBlob(mode === 'au hasard' ? undefined : `joueur:${i}:DAILY`);
      rarete[b.rarity] = (rarete[b.rarity] ?? 0) + 1;
      blob[b.id] = (blob[b.id] ?? 0) + 1;
    }
    // Écart accepté : cinq fois l'écart type.
    const proche = (n: number, p: number) => expect(Math.abs(n - N * p)).toBeLessThan(5 * Math.sqrt(N * p * (1 - p)));
    proche(rarete.COMMON, 0.75);
    proche(rarete.RARE, 0.2);
    proche(rarete.EPIC, 0.045);
    proche(rarete.LEGENDARY, 0.005);
    expect(Object.keys(blob)).toHaveLength(30);
    for (const b of await catalog.activeBlobs()) proche(blob[b.id], { COMMON: 0.75 / 14, RARE: 0.2 / 9, EPIC: 0.045 / 5, LEGENDARY: 0.005 / 2 }[b.rarity]);
  });
});

describe('relâcher', () => {
  it.each([
    ['pimou', 30],
    ['minwi', 100],
    ['kling', 450],
    ['tempo', 2500],
  ])('un doublon de %s donne %i gouttes', async (blobId, gain) => {
    const p = await w.player();
    const [a, b] = [await w.give(p, blobId), await w.give(p, blobId)];
    expect((await p.post(`/copies/${a.id}/release`).expect(200)).body).toMatchObject({ gained: gain, drops: 200 + gain, left: 1 });
    expect((await p.post(`/copies/${b.id}/release`).expect(409)).body.code).toBe('LAST_ONE');
  });

  it('un blob payant ne donne aucune goutte', async () => {
    const p = await w.player();
    const paid = await w.give(p, 'tempo', 'PAID');
    await w.give(p, 'tempo');
    expect((await p.post(`/copies/${paid.id}/release`).expect(200)).body).toMatchObject({ gained: 0, drops: 200 });
  });

  it('relâcher ses deux exemplaires en même temps en laisse toujours un', async () => {
    const p = await w.player();
    const [a, b] = [await w.give(p, 'pimou'), await w.give(p, 'pimou')];
    const res = await Promise.all([a, b].map((c) => p.post(`/copies/${c.id}/release`)));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await w.db.copy.count({ where: { ownerId: p.id, blobId: 'pimou' } })).toBe(1);
  });

  it('la fiche montre les exemplaires et leurs propriétaires', async () => {
    const p = await w.player();
    const s = (await p.get('/collection/snouz').expect(200)).body;
    expect(s.count).toBe(1);
    expect(s.copies[0].owners).toMatchObject([{ me: true }]);
    await p.get('/collection/zero').expect(404);
  });
});
