import { Injectable } from '@nestjs/common';
import { Bubbles, view } from '../bubbles/bubbles.service.js';
import { Catalog } from '../catalog/catalog.service.js';
import { AppError } from '../common/errors.js';
import { env } from '../config/env.js';
import { Db } from '../db/db.service.js';
import { hatch, lockMe } from '../db/ledger.js';
import type { Store } from '../generated/prisma/client.js';
import { checkApple, checkGoogle, type Receipt } from './receipts.js';

@Injectable()
export class Purchases {
  constructor(
    private readonly db: Db,
    private readonly catalog: Catalog,
    private readonly bubbles: Bubbles,
  ) {}

  /** Une bulle payante ne sort que d'ici, et seulement avec un reçu vérifié auprès du magasin. */
  async open(playerId: string, store: Store, receipt: string) {
    if (!(await this.catalog.purchasesOn())) throw new AppError('FEATURE_OFF');
    const t = await this.bubbles.today();
    const { transactionId } = await this.verify(store, receipt, playerId, t.now);
    const productId = env.PURCHASE_PRODUCT_ID!;
    const blob = await this.catalog.drawBlob();
    return this.db.tx(async (tx) => {
      await lockMe(tx, playerId);
      const neuf = await tx.purchase.createMany({ data: [{ playerId, store, transactionId, productId }], skipDuplicates: true });
      if (!neuf.count) {
        // Réponse perdue en route : le même joueur retrouve son blob, sans nouveau tirage.
        const p = await tx.purchase.findUniqueOrThrow({ where: { store_transactionId: { store, transactionId } } });
        const copy = p.playerId === playerId && p.copyId ? await tx.copy.findUnique({ where: { id: p.copyId }, include: { blob: true } }) : null;
        if (!copy) throw new AppError('RECEIPT_USED');
        return { copy: view(copy), rarity: copy.blob.rarity, isNew: false };
      }
      const already = await tx.copy.count({ where: { ownerId: playerId, blobId: blob.id } });
      const copy = await hatch(tx, blob.id, 'PAID', playerId, t.now);
      await tx.draw.create({ data: { playerId, copyId: copy.id, kind: 'PAID', day: t.date, createdAt: t.now } });
      await tx.purchase.update({ where: { store_transactionId: { store, transactionId } }, data: { copyId: copy.id } });
      return { copy: view(copy), rarity: blob.rarity, isNew: already === 0 };
    });
  }

  private async verify(store: Store, receipt: string, playerId: string, now: Date): Promise<Receipt> {
    const productId = env.PURCHASE_PRODUCT_ID!;
    try {
      return store === 'APPLE' ? await checkApple(receipt, productId, playerId, now) : await checkGoogle(receipt, productId, playerId);
    } catch {
      throw new AppError('RECEIPT_REFUSED');
    }
  }
}
