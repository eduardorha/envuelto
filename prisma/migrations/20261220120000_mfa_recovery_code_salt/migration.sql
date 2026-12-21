-- AlterTable
ALTER TABLE "MfaRecoveryCode" ADD COLUMN "salt" TEXT NOT NULL DEFAULT '';

-- Backfill existing recovery codes with a random salt and re-hash is not possible
-- without the original codes. Existing codes remain valid until regenerated.
-- New codes will use per-code salt.
