import { Injectable } from '@nestjs/common';
import { Bubbles, view } from '../bubbles/bubbles.service.js';
import { Catalog } from '../catalog/catalog.service.js';
import { AppError } from '../common/errors.js';
import { Db, type Tx } from '../db/db.service.js';
import { hatch, lockMe } from '../db/ledger.js';
import type { Blob, Copy, Store } from '../generated/prisma/client.js';
import { checkApple, checkGoogle, type Receipt } from './receipts.js';

export type Paid = { store: Store; productId: string; receipt: string };

@Injectable()
export class Purchases {
  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly bubbles: Bubbles,
  ) {}

  /**
   * Les bulles payantes ne sortent que d'ici, et seulement avec un reçu vérifié auprès du magasin.
   * Reçu, tirages et blobs s'écrivent ensemble, avant l'animation : app fermée, rien n'est perdu.
   */
  async open(playerId: string, { store, productId, receipt }: Paid) {
    if (!(await this.catalog.purchasesOn())) throw new AppError('FEATURE_OFF');
    const pack = await this.catalog.packOf(productId);
    if (!pack) throw new AppError('RECEIPT_REFUSED');
    const { size } = pack;
    const t = await this.bubbles.today();
    const { transactionId } = await this.verify(store, receipt, productId, playerId, t.now);
    // Chaque bulle est tirée à part, avec les mêmes chances.
    const blobs = await Promise.all(Array.from({ length: size }, () => this.catalog.drawBlob()));
    return this.db.tx(async (tx) => {
      await lockMe(tx, playerId);
      const neuf = await tx.purchase.createMany({ data: [{ playerId, store, transactionId, productId, size }], skipDuplicates: true });
      const { id, playerId: buyer } = await tx.purchase.findUniqueOrThrow({ where: { store_transactionId: { store, transactionId } } });
      if (!neuf.count) return this.again(tx, id, buyer === playerId);
      const owned = await tx.copy.findMany({ where: { ownerId: playerId, blobId: { in: blobs.map((b) => b.id) } }, select: { blobId: true }, distinct: ['blobId'] });
      const known = new Set(owned.map((c) => c.blobId));
      const copies: Copy[] = [];
      // Toujours dans le même ordre de blobs : deux packs ouverts ensemble ne se bloquent pas.
      const order = blobs.map((b, i) => ({ b, i })).sort((x, y) => (x.b.id < y.b.id ? -1 : 1));
      for (const { b, i } of order) copies[i] = await hatch(tx, b.id, 'PAID', playerId, t.now);
      await tx.draw.createMany({ data: copies.map((c) => ({ playerId, copyId: c.id, kind: 'PAID' as const, day: t.date, purchaseId: id, createdAt: t.now })) });
      return {
        opened: copies.map((copy, i) => {
          const isNew = !known.has(copy.blobId);
          known.add(copy.blobId);
          return line(copy, blobs[i], isNew);
        }),
      };
    });
  }

  /** Réponse perdue en route : le même joueur retrouve ses blobs, sans nouveau tirage. */
  private async again(tx: Tx, purchaseId: string, mine: boolean) {
    const draws = mine ? await tx.draw.findMany({ where: { purchaseId }, orderBy: { id: 'asc' }, include: { copy: { include: { blob: true } } } }) : [];
    if (!draws.length) throw new AppError('RECEIPT_USED');
    return { opened: draws.map(({ copy }) => line(copy, copy.blob, false)) };
  }

  private async verify(store: Store, receipt: string, productId: string, playerId: string, now: Date): Promise<Receipt> {
    try {
      return store === 'APPLE' ? await checkApple(receipt, productId, playerId, now) : await checkGoogle(receipt, productId, playerId);
    } catch {
      throw new AppError('RECEIPT_REFUSED');
    }
  }
}

const line = (copy: Copy, blob: Blob, isNew: boolean) => ({ copy: view(copy), rarity: blob.rarity, isNew });
