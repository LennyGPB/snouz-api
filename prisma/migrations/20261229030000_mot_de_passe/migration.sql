-- Haché avec scrypt. Vide pour les comptes Google, Apple ou par code.
ALTER TABLE "Player" ADD COLUMN "passwordHash" TEXT;
