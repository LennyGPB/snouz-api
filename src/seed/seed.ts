import { hashPassword } from '../accounts/passwords.js';
import { DEFAULTS } from '../catalog/settings.js';
import { asDate, Clock, gameDay } from '../common/clock.js';
import { env } from '../config/env.js';
import { Db } from '../db/db.service.js';
import { hatch, moveDrops } from '../db/ledger.js';
import { BLOBS } from './blobs.js';

const DAY = 86_400_000;

/** Les blobs et les réglages. Ne touche jamais à ce que l'admin a déjà changé. */
export async function seedBase(db: Db) {
  await db.blob.createMany({ data: BLOBS, skipDuplicates: true });
  await db.setting.createMany({ data: Object.entries(DEFAULTS).map(([key, value]) => ({ key, value })), skipDuplicates: true });
}

const JOUEURS = [
  { email: 'lenny@exemple.test', name: 'Lenny', friendCode: 'LENNY-DEV2', drops: 2450, avatar: 'snouz', blobs: 'snouz pimou pimou soko vuh glagla plouk flotti minwi ideo kling' },
  { email: 'nina@exemple.test', name: 'Nina', friendCode: 'NINA-DEV2', drops: 1200, avatar: 'minwi', blobs: 'snouz soko vuh glagla croki melo flotti minwi foto miro sire' },
  { email: 'sami@exemple.test', name: 'Sami', friendCode: 'SAMI-DEV2', drops: 640, avatar: 'plouk', blobs: 'snouz plouk soko pimou' },
  { email: 'ines@exemple.test', name: 'Inès', friendCode: 'INES-DEV2', drops: 5200, avatar: 'pimou', blobs: 'snouz pimou soko vuh glagla plouk bulo moka cactou boinko popko babou flotti ideo dede disko zero' },
];

/** Mot de passe des joueurs d'exemple. Ils n'existent qu'en développement. */
const PASSWORD = 'snouz1234';

/** Quatre joueurs d'exemple, amis entre eux, avec un Marché vivant. Développement seulement. */
async function seedPlayers(db: Db) {
  if (await db.player.count({ where: { email: JOUEURS[0].email } })) {
    // Base d'avant les mots de passe.
    for (const j of JOUEURS) await db.player.updateMany({ where: { email: j.email, passwordHash: null }, data: { passwordHash: await hashPassword(PASSWORD) } });
    return;
  }
  const now = new Clock().now();
  const today = asDate(gameDay(now, 0));
  const ids: string[] = [];
  const copies = new Map<string, string>();
  for (const j of JOUEURS) {
    const passwordHash = await hashPassword(PASSWORD);
    await db.tx(async (tx) => {
      const p = await tx.player.create({
        data: {
          email: j.email,
          passwordHash,
          name: j.name,
          friendCode: j.friendCode,
          birthDate: asDate('2000-01-01'),
          avatarBlobId: j.avatar,
          playDays: 5,
          lastPlayDay: new Date(today.getTime() - DAY),
          createdAt: new Date(now.getTime() - 10 * DAY),
        },
      });
      await moveDrops(tx, p.id, j.drops, 'SIGNUP', 'signup');
      ids.push(p.id);
      for (const [i, blobId] of j.blobs.split(' ').entries()) {
        const c = await hatch(tx, blobId, 'FREE', p.id, new Date(now.getTime() - (20 - i) * 0.4 * DAY));
        copies.set(`${j.name}:${blobId}`, c.id);
      }
    });
  }
  const paires = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => (a < b ? { aId: a, bId: b } : { aId: b, bId: a })));
  await db.friendship.createMany({ data: paires });
  const vente = async (vendeur: number, blobId: string, price: number) => {
    const copyId = copies.get(`${JOUEURS[vendeur].name}:${blobId}`)!;
    await db.listing.create({ data: { sellerId: ids[vendeur], copyId, price, rarity: BLOBS.find((b) => b.id === blobId)!.rarity } });
  };
  for (const [v, b, p] of [
    [1, 'croki', 90],
    [1, 'melo', 120],
    [1, 'foto', 420],
    [1, 'miro', 380],
    [3, 'bulo', 110],
    [3, 'moka', 150],
    [3, 'cactou', 95],
    [3, 'boinko', 140],
    [3, 'popko', 130],
    [3, 'dede', 460],
    [3, 'disko', 1900],
    [2, 'plouk', 100],
  ] as const)
    await vente(v, b, p);
  await db.trade.create({
    data: { fromId: ids[1], toId: ids[0], offeredId: copies.get('Nina:sire')!, wantedId: copies.get('Lenny:kling')!, expiresAt: new Date(now.getTime() + 7 * DAY) },
  });
  await db.notice.create({ data: { playerId: ids[0], type: 'TRADE_RECEIVED', data: { playerId: ids[1], blobId: 'sire', otherBlobId: 'kling' } } });
}

if (process.argv[1] === import.meta.filename) {
  const db = new Db();
  await seedBase(db);
  if (env.NODE_ENV === 'development') await seedPlayers(db);
  await db.$disconnect();
  console.log('Base prête.');
}
