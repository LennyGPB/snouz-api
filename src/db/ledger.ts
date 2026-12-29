import { AppError } from '../common/errors.js';
import type { Copy, DropReason, Origin, Player } from '../generated/prisma/client.js';
import type { Tx } from './db.service.js';

/*
 * Ordre des verrous, le même partout pour éviter les blocages croisés :
 * enchère, puis joueurs (triés), puis exemplaires (triés), puis annonce ou échange, puis blob.
 * FOR NO KEY UPDATE : ne gêne pas les lignes qui pointent vers celle-ci.
 */

export async function lockPlayers(tx: Tx, ids: string[]): Promise<Map<string, Player>> {
  const rows = await tx.$queryRaw<Player[]>`
    SELECT * FROM "Player" WHERE "id" = ANY(${[...new Set(ids)]}::uuid[]) ORDER BY "id" FOR NO KEY UPDATE`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** Verrouille le joueur qui agit, et refuse s'il est banni ou parti. */
export async function lockMe(tx: Tx, id: string): Promise<Player> {
  return checkMe((await lockPlayers(tx, [id])).get(id));
}

export function checkMe(me: Player | undefined): Player {
  if (!me) throw new AppError('UNAUTHENTICATED');
  if (me.bannedAt) throw new AppError('BANNED');
  return me;
}

export async function lockCopies(tx: Tx, ids: string[]): Promise<Map<string, Copy>> {
  const rows = await tx.$queryRaw<Copy[]>`
    SELECT * FROM "Copy" WHERE "id" = ANY(${[...new Set(ids)]}::uuid[]) ORDER BY "id" FOR NO KEY UPDATE`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** Seule porte d'entrée pour bouger des gouttes : le solde et l'historique avancent ensemble. */
export async function moveDrops(tx: Tx, playerId: string, delta: number, reason: DropReason, refId?: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ drops: number }[]>`
    UPDATE "Player" SET "drops" = "drops" + ${delta}
    WHERE "id" = ${playerId}::uuid AND "drops" + ${delta} >= 0 RETURNING "drops"`;
  if (!row) throw new AppError('NOT_ENOUGH_DROPS');
  await tx.dropEntry.create({ data: { playerId, delta, balance: row.drops, reason, refId } });
  return row.drops;
}

/** Fait éclore un nouvel exemplaire numéroté. */
export async function hatch(tx: Tx, blobId: string, origin: Origin, ownerId: string, at: Date): Promise<Copy> {
  const { issued } = await tx.blob.update({ where: { id: blobId }, data: { issued: { increment: 1 } }, select: { issued: true } });
  const copy = await tx.copy.create({ data: { blobId, number: issued, origin, ownerId, hatchedAt: at, acquiredAt: at } });
  await tx.ownership.create({ data: { copyId: copy.id, playerId: ownerId, since: at } });
  return copy;
}

/** Donne un exemplaire déjà verrouillé à un autre joueur. Les échanges en attente dessus tombent. */
export async function giveCopy(tx: Tx, copyId: string, toId: string, at: Date) {
  await tx.copy.update({ where: { id: copyId }, data: { ownerId: toId, acquiredAt: at } });
  await tx.ownership.create({ data: { copyId, playerId: toId, since: at } });
  await dropTradesOn(tx, [copyId], at);
}

export async function dropTradesOn(tx: Tx, copyIds: string[], at: Date) {
  await tx.trade.updateMany({
    where: { status: 'PENDING', OR: [{ offeredId: { in: copyIds } }, { wantedId: { in: copyIds } }] },
    data: { status: 'CANCELLED', resolvedAt: at },
  });
}

export const isListed = async (tx: Tx, copyId: string) => (await tx.listing.count({ where: { copyId, status: 'ACTIVE' } })) > 0;
