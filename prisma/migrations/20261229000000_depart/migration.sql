-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('PLAYER', 'ADMIN');

-- CreateEnum
CREATE TYPE "Rarity" AS ENUM ('COMMON', 'RARE', 'EPIC', 'LEGENDARY');

-- CreateEnum
CREATE TYPE "Origin" AS ENUM ('FREE', 'PAID', 'AUCTION');

-- CreateEnum
CREATE TYPE "DrawKind" AS ENUM ('DAILY', 'EARNED', 'PAID');

-- CreateEnum
CREATE TYPE "SessionKind" AS ENUM ('APP', 'ADMIN');

-- CreateEnum
CREATE TYPE "DropReason" AS ENUM ('SIGNUP', 'DAILY_BUBBLE', 'RELEASE', 'SALE', 'PURCHASE', 'BID', 'BID_REFUND');

-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('ACTIVE', 'SOLD', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "TradeStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REFUSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReportReason" AS ENUM ('NAME', 'CHEATING', 'TRADE_SPAM', 'OTHER');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "AuctionStatus" AS ENUM ('PLANNED', 'SETTLED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "NoticeType" AS ENUM ('TRADE_RECEIVED', 'TRADE_ACCEPTED', 'SALE', 'AUCTION_WON', 'AUCTION_LOST', 'VISIT');

-- CreateEnum
CREATE TYPE "Store" AS ENUM ('APPLE', 'GOOGLE');

-- CreateTable
CREATE TABLE "Player" (
    "id" UUID NOT NULL,
    "email" TEXT,
    "googleSub" TEXT,
    "appleSub" TEXT,
    "birthDate" DATE NOT NULL,
    "name" VARCHAR(16),
    "friendCode" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'PLAYER',
    "lang" VARCHAR(2) NOT NULL DEFAULT 'fr',
    "drops" INTEGER NOT NULL DEFAULT 0,
    "avatarBlobId" TEXT,
    "playDays" INTEGER NOT NULL DEFAULT 0,
    "lastPlayDay" DATE,
    "bubbleNoticeDay" DATE,
    "notifyBubble" BOOLEAN NOT NULL DEFAULT false,
    "notifyAuction" BOOLEAN NOT NULL DEFAULT false,
    "notifyTrades" BOOLEAN NOT NULL DEFAULT false,
    "bannedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Player_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "kind" "SessionKind" NOT NULL DEFAULT 'APP',
    "secretHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoginCode" (
    "id" UUID NOT NULL,
    "emailHash" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Blob" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rarity" "Rarity" NOT NULL,
    "color" TEXT NOT NULL,
    "swallowedFr" TEXT NOT NULL,
    "swallowedEn" TEXT NOT NULL,
    "problemFr" TEXT NOT NULL,
    "problemEn" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "imageUrl" TEXT,
    "issued" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Blob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Copy" (
    "id" UUID NOT NULL,
    "blobId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "origin" "Origin" NOT NULL,
    "ownerId" UUID,
    "hatchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acquiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),

    CONSTRAINT "Copy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ownership" (
    "id" UUID NOT NULL,
    "copyId" UUID NOT NULL,
    "playerId" UUID,
    "since" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Ownership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Draw" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "copyId" UUID NOT NULL,
    "kind" "DrawKind" NOT NULL,
    "day" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Draw_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BubbleDay" (
    "playerId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "earnedBy" TEXT NOT NULL,

    CONSTRAINT "BubbleDay_pkey" PRIMARY KEY ("playerId","day")
);

-- CreateTable
CREATE TABLE "DropEntry" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "delta" INTEGER NOT NULL,
    "balance" INTEGER NOT NULL,
    "reason" "DropReason" NOT NULL,
    "refId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DropEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Listing" (
    "id" UUID NOT NULL,
    "copyId" UUID NOT NULL,
    "sellerId" UUID,
    "buyerId" UUID,
    "price" INTEGER NOT NULL,
    "rarity" "Rarity" NOT NULL,
    "status" "ListingStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "soldAt" TIMESTAMP(3),
    "claimedAt" TIMESTAMP(3),

    CONSTRAINT "Listing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trade" (
    "id" UUID NOT NULL,
    "fromId" UUID NOT NULL,
    "toId" UUID NOT NULL,
    "offeredId" UUID NOT NULL,
    "wantedId" UUID NOT NULL,
    "status" "TradeStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "Trade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Friendship" (
    "aId" UUID NOT NULL,
    "bId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Friendship_pkey" PRIMARY KEY ("aId","bId")
);

-- CreateTable
CREATE TABLE "Visit" (
    "visitorId" UUID NOT NULL,
    "hostId" UUID NOT NULL,
    "day" DATE NOT NULL,

    CONSTRAINT "Visit_pkey" PRIMARY KEY ("visitorId","hostId","day")
);

-- CreateTable
CREATE TABLE "Block" (
    "blockerId" UUID NOT NULL,
    "blockedId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Block_pkey" PRIMARY KEY ("blockerId","blockedId")
);

-- CreateTable
CREATE TABLE "Report" (
    "id" UUID NOT NULL,
    "reporterId" UUID,
    "targetId" UUID NOT NULL,
    "reason" "ReportReason" NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Auction" (
    "id" UUID NOT NULL,
    "blobId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "startPrice" INTEGER NOT NULL,
    "stepPercent" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "status" "AuctionStatus" NOT NULL DEFAULT 'PLANNED',
    "leaderId" UUID,
    "leadAmount" INTEGER,
    "copyId" UUID,
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Auction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bid" (
    "id" UUID NOT NULL,
    "auctionId" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Bid_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notice" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "type" "NoticeType" NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceToken" (
    "token" TEXT NOT NULL,
    "playerId" UUID NOT NULL,
    "platform" VARCHAR(8) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeviceToken_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "Purchase" (
    "id" UUID NOT NULL,
    "playerId" UUID,
    "store" "Store" NOT NULL,
    "transactionId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Purchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayerAction" (
    "playerId" UUID NOT NULL,
    "key" VARCHAR(64) NOT NULL,
    "name" TEXT NOT NULL,
    "response" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayerAction_pkey" PRIMARY KEY ("playerId","key")
);

-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AdminLog" (
    "id" UUID NOT NULL,
    "adminId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Player_email_key" ON "Player"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Player_googleSub_key" ON "Player"("googleSub");

-- CreateIndex
CREATE UNIQUE INDEX "Player_appleSub_key" ON "Player"("appleSub");

-- CreateIndex
CREATE UNIQUE INDEX "Player_friendCode_key" ON "Player"("friendCode");

-- CreateIndex
CREATE INDEX "Session_playerId_idx" ON "Session"("playerId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE INDEX "LoginCode_emailHash_createdAt_idx" ON "LoginCode"("emailHash", "createdAt");

-- CreateIndex
CREATE INDEX "LoginCode_expiresAt_idx" ON "LoginCode"("expiresAt");

-- CreateIndex
CREATE INDEX "Copy_ownerId_blobId_idx" ON "Copy"("ownerId", "blobId");

-- CreateIndex
CREATE UNIQUE INDEX "Copy_blobId_number_key" ON "Copy"("blobId", "number");

-- CreateIndex
CREATE INDEX "Ownership_copyId_since_idx" ON "Ownership"("copyId", "since");

-- CreateIndex
CREATE INDEX "Ownership_playerId_idx" ON "Ownership"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "Draw_copyId_key" ON "Draw"("copyId");

-- CreateIndex
CREATE INDEX "Draw_playerId_createdAt_idx" ON "Draw"("playerId", "createdAt");

-- CreateIndex
CREATE INDEX "DropEntry_playerId_createdAt_idx" ON "DropEntry"("playerId", "createdAt");

-- CreateIndex
CREATE INDEX "Listing_copyId_idx" ON "Listing"("copyId");

-- CreateIndex
CREATE INDEX "Listing_sellerId_status_createdAt_idx" ON "Listing"("sellerId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Listing_buyerId_idx" ON "Listing"("buyerId");

-- CreateIndex
CREATE INDEX "Trade_toId_status_createdAt_idx" ON "Trade"("toId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Trade_fromId_createdAt_idx" ON "Trade"("fromId", "createdAt");

-- CreateIndex
CREATE INDEX "Trade_offeredId_idx" ON "Trade"("offeredId");

-- CreateIndex
CREATE INDEX "Trade_wantedId_idx" ON "Trade"("wantedId");

-- CreateIndex
CREATE INDEX "Friendship_bId_idx" ON "Friendship"("bId");

-- CreateIndex
CREATE INDEX "Visit_hostId_idx" ON "Visit"("hostId");

-- CreateIndex
CREATE INDEX "Visit_day_idx" ON "Visit"("day");

-- CreateIndex
CREATE INDEX "Block_blockedId_idx" ON "Block"("blockedId");

-- CreateIndex
CREATE INDEX "Report_status_createdAt_idx" ON "Report"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Report_targetId_idx" ON "Report"("targetId");

-- CreateIndex
CREATE INDEX "Report_reporterId_idx" ON "Report"("reporterId");

-- CreateIndex
CREATE UNIQUE INDEX "Auction_copyId_key" ON "Auction"("copyId");

-- CreateIndex
CREATE INDEX "Auction_status_startsAt_idx" ON "Auction"("status", "startsAt");

-- CreateIndex
CREATE INDEX "Auction_leaderId_idx" ON "Auction"("leaderId");

-- CreateIndex
CREATE INDEX "Bid_playerId_idx" ON "Bid"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "Bid_auctionId_amount_key" ON "Bid"("auctionId", "amount");

-- CreateIndex
CREATE INDEX "Notice_playerId_createdAt_idx" ON "Notice"("playerId", "createdAt");

-- CreateIndex
CREATE INDEX "Notice_createdAt_idx" ON "Notice"("createdAt");

-- CreateIndex
CREATE INDEX "DeviceToken_playerId_idx" ON "DeviceToken"("playerId");

-- CreateIndex
CREATE INDEX "Purchase_playerId_idx" ON "Purchase"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "Purchase_store_transactionId_key" ON "Purchase"("store", "transactionId");

-- CreateIndex
CREATE INDEX "PlayerAction_createdAt_idx" ON "PlayerAction"("createdAt");

-- CreateIndex
CREATE INDEX "AdminLog_createdAt_idx" ON "AdminLog"("createdAt");

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_avatarBlobId_fkey" FOREIGN KEY ("avatarBlobId") REFERENCES "Blob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Copy" ADD CONSTRAINT "Copy_blobId_fkey" FOREIGN KEY ("blobId") REFERENCES "Blob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Copy" ADD CONSTRAINT "Copy_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ownership" ADD CONSTRAINT "Ownership_copyId_fkey" FOREIGN KEY ("copyId") REFERENCES "Copy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ownership" ADD CONSTRAINT "Ownership_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Draw" ADD CONSTRAINT "Draw_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Draw" ADD CONSTRAINT "Draw_copyId_fkey" FOREIGN KEY ("copyId") REFERENCES "Copy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BubbleDay" ADD CONSTRAINT "BubbleDay_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DropEntry" ADD CONSTRAINT "DropEntry_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_copyId_fkey" FOREIGN KEY ("copyId") REFERENCES "Copy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trade" ADD CONSTRAINT "Trade_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trade" ADD CONSTRAINT "Trade_toId_fkey" FOREIGN KEY ("toId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trade" ADD CONSTRAINT "Trade_offeredId_fkey" FOREIGN KEY ("offeredId") REFERENCES "Copy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trade" ADD CONSTRAINT "Trade_wantedId_fkey" FOREIGN KEY ("wantedId") REFERENCES "Copy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_aId_fkey" FOREIGN KEY ("aId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_bId_fkey" FOREIGN KEY ("bId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Block" ADD CONSTRAINT "Block_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Block" ADD CONSTRAINT "Block_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_blobId_fkey" FOREIGN KEY ("blobId") REFERENCES "Blob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_leaderId_fkey" FOREIGN KEY ("leaderId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_copyId_fkey" FOREIGN KEY ("copyId") REFERENCES "Copy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bid" ADD CONSTRAINT "Bid_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "Auction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bid" ADD CONSTRAINT "Bid_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notice" ADD CONSTRAINT "Notice_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerAction" ADD CONSTRAINT "PlayerAction_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Règles gardées par la base elle-même, que Prisma ne sait pas écrire.
ALTER TABLE "Player" ADD CONSTRAINT "Player_drops_positif" CHECK ("drops" >= 0);
ALTER TABLE "Player" ADD CONSTRAINT "Player_une_connexion" CHECK (num_nonnulls("email", "googleSub", "appleSub") >= 1);
ALTER TABLE "DropEntry" ADD CONSTRAINT "DropEntry_solde_positif" CHECK ("balance" >= 0);
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_prix_positif" CHECK ("price" > 0);
ALTER TABLE "Copy" ADD CONSTRAINT "Copy_numero_positif" CHECK ("number" > 0);
ALTER TABLE "Copy" ADD CONSTRAINT "Copy_relache_sans_proprietaire" CHECK ("releasedAt" IS NULL OR "ownerId" IS NULL);
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_ordre" CHECK ("aId" < "bId");
ALTER TABLE "Block" ADD CONSTRAINT "Block_pas_soi" CHECK ("blockerId" <> "blockedId");
ALTER TABLE "Trade" ADD CONSTRAINT "Trade_deux_joueurs" CHECK ("fromId" <> "toId" AND "offeredId" <> "wantedId");
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_dates" CHECK ("endsAt" > "startsAt");
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_mises" CHECK ("startPrice" > 0 AND "stepPercent" BETWEEN 1 AND 100);
ALTER TABLE "Auction" ADD CONSTRAINT "Auction_tete" CHECK (("leadAmount" IS NULL) = ("leaderId" IS NULL) OR "status" <> 'PLANNED');
ALTER TABLE "Bid" ADD CONSTRAINT "Bid_positif" CHECK ("amount" > 0);
ALTER TABLE "LoginCode" ADD CONSTRAINT "LoginCode_essais" CHECK ("attempts" BETWEEN 0 AND 5);

-- Une seule annonce active par exemplaire.
CREATE UNIQUE INDEX "Listing_une_active" ON "Listing" ("copyId") WHERE "status" = 'ACTIVE';
-- Le Marché : les annonces actives, par rareté ou toutes, les plus récentes d'abord.
CREATE INDEX "Listing_marche" ON "Listing" ("createdAt" DESC, "id" DESC) WHERE "status" = 'ACTIVE';
CREATE INDEX "Listing_marche_rarete" ON "Listing" ("rarity", "createdAt" DESC, "id" DESC) WHERE "status" = 'ACTIVE';
-- Une bulle offerte et une bulle gagnée par jour, pas plus.
CREATE UNIQUE INDEX "Draw_gratuites" ON "Draw" ("playerId", "day", "kind") WHERE "kind" <> 'PAID';
-- Pas deux fois la même proposition en attente.
CREATE UNIQUE INDEX "Trade_en_attente" ON "Trade" ("offeredId", "wantedId") WHERE "status" = 'PENDING';
-- Un gain unique ne tombe qu'une fois.
CREATE UNIQUE INDEX "DropEntry_unique" ON "DropEntry" ("playerId", "reason", "refId")
  WHERE "reason" IN ('SIGNUP', 'DAILY_BUBBLE', 'RELEASE', 'SALE', 'PURCHASE');
