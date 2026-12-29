import { env } from '../src/config/env.js';
import { World, type Joueur } from './world.js';

// Le magasin est imité : le reçu dit seulement son numéro. Sa vraie vérification a son propre test.
vi.mock('../src/purchases/receipts.js', () => ({
  checkApple: (receipt: string) => (receipt.startsWith('faux') ? Promise.reject(new Error('refusé')) : Promise.resolve({ transactionId: receipt })),
}));

let w: World;
let p: Joueur;
const pay = (who: Joueur, receipt: string, productId = 'bulles.3') => who.post('/purchases', { store: 'APPLE', productId, receipt: receipt.padEnd(12, '-') });
type Line = { copy: { id: string; blobId: string; number: number }; rarity: string; isNew: boolean };

beforeAll(async () => {
  w = await World.create();
  for (const size of [1, 3, 10]) await w.db.pack.update({ where: { size }, data: { price: size * 100, productId: `bulles.${size}` } });
  env.APPLE_BUNDLE_ID = 'app.test';
  await w.set('features', { purchases: true });
  p = await w.player();
});
afterAll(async () => {
  await w.checkLedger();
  await w.close();
});

describe('packs de bulles', () => {
  it('le catalogue donne les prix, et rien quand les achats sont coupés', async () => {
    expect((await p.get('/home')).body.catalog.packs).toEqual([1, 3, 10].map((size) => ({ size, productId: `bulles.${size}`, price: size * 100 })));
    await w.set('features', { purchases: false });
    expect((await p.get('/home')).body.catalog.packs).toEqual([1, 3, 10].map((size) => ({ size, productId: null, price: null })));
    expect((await pay(p, 'coupe').expect(403)).body.code).toBe('FEATURE_OFF');
    await w.set('features', { purchases: true });
  });

  it.each([1, 3, 10])('un pack de %i donne ce nombre de blobs, reçu et tirages enregistrés', async (size) => {
    const before = await w.db.copy.count({ where: { ownerId: p.id, origin: 'PAID' } });
    const { opened } = (await pay(p, `pack${size}`, `bulles.${size}`).expect(201)).body as { opened: Line[] };
    expect(opened).toHaveLength(size);
    expect(new Set(opened.map((o) => o.copy.id)).size).toBe(size);
    expect(await w.db.copy.count({ where: { ownerId: p.id, origin: 'PAID' } })).toBe(before + size);
    const bought = await w.db.purchase.findFirstOrThrow({ where: { productId: `bulles.${size}` }, include: { draws: true } });
    expect(bought.size).toBe(size);
    expect(bought.draws.map((d) => d.copyId).sort()).toEqual(opened.map((o) => o.copy.id).sort());
    expect(bought.draws.every((d) => d.kind === 'PAID')).toBe(true);
  });

  it('« nouveau » une seule fois par blob, même deux fois dans le pack', async () => {
    const neuf = await w.player();
    const { opened } = (await pay(neuf, 'nouveaux', 'bulles.10').expect(201)).body as { opened: Line[] };
    const seen = new Set((await w.db.copy.findMany({ where: { ownerId: neuf.id, origin: 'FREE' } })).map((c) => c.blobId));
    for (const o of opened) {
      expect(o.isNew).toBe(!seen.has(o.copy.blobId));
      seen.add(o.copy.blobId);
    }
  });

  it('un reçu ne sert qu’une fois : le même joueur retrouve ses blobs, un autre est refusé', async () => {
    const ids = (r: { body: { opened: Line[] } }) => r.body.opened.map((o) => o.copy.id).sort();
    const [a, b] = await Promise.all([pay(p, 'double').expect(201), pay(p, 'double').expect(201)]);
    expect(ids(a)).toEqual(ids(b));
    expect(ids(await pay(p, 'double').expect(201))).toEqual(ids(a));
    const voleur = await w.player();
    expect((await pay(voleur, 'double')).body.code).toBe('RECEIPT_USED');
    expect(await w.db.copy.count({ where: { ownerId: voleur.id, origin: 'PAID' } })).toBe(0);
  });

  it('reçu faux ou produit inconnu : rien n’est écrit', async () => {
    const q = await w.player();
    expect((await pay(q, 'faux')).body.code).toBe('RECEIPT_REFUSED');
    expect((await pay(q, 'inconnu', 'autre')).body.code).toBe('RECEIPT_REFUSED');
    expect(await w.db.purchase.count({ where: { playerId: q.id } })).toBe(0);
    expect(await w.db.copy.count({ where: { ownerId: q.id, origin: 'PAID' } })).toBe(0);
  });

  it('une panne au milieu du pack annule tout, le reçu reste utilisable', async () => {
    const q = await w.player();
    await w.db.$executeRawUnsafe(`ALTER TABLE "Draw" ADD CONSTRAINT "panne" CHECK ("playerId" <> '${q.id}') NOT VALID`);
    await pay(q, 'panne').expect(500);
    expect(await w.db.copy.count({ where: { ownerId: q.id, origin: 'PAID' } })).toBe(0);
    expect(await w.db.purchase.count({ where: { playerId: q.id } })).toBe(0);
    await w.db.$executeRaw`ALTER TABLE "Draw" DROP CONSTRAINT "panne"`;
    expect((await pay(q, 'panne').expect(201)).body.opened).toHaveLength(3);
  });

  it('quatre packs de 10 ouverts en même temps passent tous', async () => {
    const all = await Promise.all(Array.from({ length: 4 }, () => w.player()));
    const res = await Promise.all(all.map((q, i) => pay(q, `foule${i}`, 'bulles.10')));
    expect(res.map((r) => r.status)).toEqual([201, 201, 201, 201]);
  });
});
