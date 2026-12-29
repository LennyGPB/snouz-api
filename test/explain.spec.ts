import { World } from './world.js';

/** Les requêtes les plus fréquentes passent par un index, sur une base remplie. */
it('EXPLAIN : aucune lecture complète de table', async () => {
  const w = await World.create();
  const p = await w.player();
  await w.db.$executeRaw`INSERT INTO "Player" ("id","email","birthDate","friendCode") SELECT gen_random_uuid(), 'x' || i || '@exemple.test', '2000-01-01', 'X-' || i FROM generate_series(1, 5000) i`;
  await w.db.$executeRaw`INSERT INTO "Copy" ("id","blobId","number","origin","ownerId") SELECT gen_random_uuid(), 'moka', row_number() OVER (), 'FREE', p."id" FROM "Player" p, generate_series(1, 8)`;
  await w.db
    .$executeRaw`INSERT INTO "Listing" ("id","copyId","sellerId","price","rarity","status","createdAt") SELECT gen_random_uuid(), "id", "ownerId", 100, 'COMMON', CASE WHEN "number" % 10 = 0 THEN 'ACTIVE' ELSE 'SOLD' END::"ListingStatus", now() - "number" * interval '1 second' FROM "Copy" WHERE "blobId" = 'moka'`;
  await w.db.$executeRaw`INSERT INTO "Notice" ("id","playerId","type","data") SELECT gen_random_uuid(), "ownerId", 'SALE', '{}' FROM "Copy" WHERE "ownerId" IS NOT NULL`;
  await w.db.$executeRaw`INSERT INTO "Draw" ("id","playerId","copyId","kind","day") SELECT gen_random_uuid(), "ownerId", "id", 'PAID', '2026-01-01' FROM "Copy" WHERE "blobId" = 'moka'`;
  await w.db
    .$executeRaw`INSERT INTO "Trade" ("id","fromId","toId","offeredId","wantedId","expiresAt","status") SELECT gen_random_uuid(), a."ownerId", b."ownerId", a."id", b."id", now(), 'ACCEPTED' FROM "Copy" a JOIN "Copy" b ON b."blobId" = a."blobId" AND b."number" = a."number" + 9 WHERE a."blobId" = 'moka'`;
  await w.db.$executeRawUnsafe('ANALYZE');

  const id = `'${p.id}'::uuid`;
  const requetes: Record<string, string> = {
    'Marché, tout': `SELECT * FROM "Listing" WHERE "status"='ACTIVE' AND "sellerId" <> ${id} ORDER BY "createdAt" DESC, "id" DESC LIMIT 13`,
    'Marché, rareté': `SELECT * FROM "Listing" WHERE "status"='ACTIVE' AND "rarity" = ANY('{RARE}'::"Rarity"[]) ORDER BY "createdAt" DESC, "id" DESC LIMIT 13`,
    'Mes ventes': `SELECT * FROM "Listing" WHERE "sellerId"=${id} AND "status"='SOLD' ORDER BY "soldAt" DESC LIMIT 20`,
    'Mon bocal': `SELECT * FROM "Copy" WHERE "ownerId"=${id} ORDER BY "acquiredAt" DESC LIMIT 60`,
    'Bulles du jour': `SELECT * FROM "Draw" WHERE "playerId"=${id} AND "day"='2026-01-01' ORDER BY "createdAt" DESC LIMIT 20`,
    Notifications: `SELECT * FROM "Notice" WHERE "playerId"=${id} ORDER BY "createdAt" DESC, "id" DESC LIMIT 31`,
    'Échanges reçus': `SELECT * FROM "Trade" WHERE "toId"=${id} AND "status"='PENDING' ORDER BY "createdAt" DESC LIMIT 21`,
    'Échanges faits': `SELECT count(*) FROM "Trade" WHERE "status"='ACCEPTED' AND ("toId"=${id} OR "fromId"=${id})`,
    'Code ami': `SELECT * FROM "Player" WHERE "friendCode"='X-12'`,
    Connexion: `SELECT * FROM "Player" WHERE "email"='x12@exemple.test'`,
  };
  const pleines: string[] = [];
  for (const [nom, sql] of Object.entries(requetes)) {
    const plan = (await w.db.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(`EXPLAIN ${sql}`)).map((l) => l['QUERY PLAN']).join('\n');
    if (/Seq Scan/.test(plan)) pleines.push(`${nom}\n${plan}`);
  }
  expect(pleines).toEqual([]);
  await w.close();
});
