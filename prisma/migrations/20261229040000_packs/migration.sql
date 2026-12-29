-- Les packs de bulles. Prix et produits se remplissent dans l'admin.
CREATE TABLE "Pack" (
    "size" INTEGER NOT NULL,
    "productId" TEXT,
    "price" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Pack_pkey" PRIMARY KEY ("size")
);
CREATE UNIQUE INDEX "Pack_productId_key" ON "Pack"("productId");
INSERT INTO "Pack" ("size") VALUES (1), (3), (10);

-- Un achat peut donner plusieurs blobs : le lien passe du reçu vers chaque tirage.
ALTER TABLE "Purchase" ADD COLUMN "size" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Draw" ADD COLUMN "purchaseId" UUID;
UPDATE "Draw" d SET "purchaseId" = p."id" FROM "Purchase" p WHERE p."copyId" = d."copyId";
ALTER TABLE "Purchase" DROP COLUMN "copyId";
CREATE INDEX "Draw_purchaseId_idx" ON "Draw"("purchaseId");
ALTER TABLE "Draw" ADD CONSTRAINT "Draw_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE SET NULL ON UPDATE CASCADE;
