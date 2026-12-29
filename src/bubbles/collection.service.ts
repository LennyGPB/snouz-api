import { Injectable } from '@nestjs/common';
import { AppError } from '../common/errors.js';
import { Db } from '../db/db.service.js';

/** Un bocal montre au plus ce nombre de blobs, les derniers arrivés d'abord. */
const JAR_MAX = 60;
const COPIES = 20;
const OWNERS = 20;

@Injectable()
export class Collection {
  constructor(private readonly db: Db) {}

  async counts(playerId: string) {
    const rows = await this.db.copy.groupBy({ by: ['blobId'], where: { ownerId: playerId }, _count: true });
    return rows.map((r) => ({ blobId: r.blobId, count: r._count }));
  }

  async jar(playerId: string) {
    const rows = await this.db.copy.findMany({
      where: { ownerId: playerId },
      orderBy: { acquiredAt: 'desc' },
      take: JAR_MAX,
      select: { id: true, blobId: true, number: true, listings: { where: { status: 'ACTIVE' }, select: { id: true, price: true } } },
    });
    return rows.map(({ listings, ...c }) => ({ ...c, listing: listings[0] ?? null }));
  }

  async mine(playerId: string) {
    const [blobs, jar] = await Promise.all([this.counts(playerId), this.jar(playerId)]);
    return { blobs, jar };
  }

  /** La fiche d'un blob : mes exemplaires, et les propriétaires de chacun. */
  async sheet(playerId: string, blobId: string) {
    const where = { ownerId: playerId, blobId };
    const [count, copies] = await Promise.all([
      this.db.copy.count({ where }),
      this.db.copy.findMany({
        where,
        orderBy: { acquiredAt: 'desc' },
        take: COPIES,
        select: {
          id: true,
          blobId: true,
          number: true,
          origin: true,
          hatchedAt: true,
          listings: { where: { status: 'ACTIVE' }, select: { id: true, price: true } },
          owners: { orderBy: { since: 'desc' }, take: OWNERS, select: { since: true, playerId: true, player: { select: { name: true, avatarBlobId: true } } } },
        },
      }),
    ]);
    if (!count) throw new AppError('NOT_FOUND');
    return {
      count,
      copies: copies.map(({ listings, owners, ...c }) => ({
        ...c,
        listing: listings[0] ?? null,
        // Un compte supprimé laisse une place sans nom.
        owners: owners.reverse().map((o) => ({ since: o.since, me: o.playerId === playerId, name: o.player?.name ?? null })),
      })),
    };
  }
}
