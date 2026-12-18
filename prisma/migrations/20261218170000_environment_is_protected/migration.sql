-- AlterTable
ALTER TABLE "Environment" ADD COLUMN "isProtected" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "WorkspaceEnvironment" ADD COLUMN "isProtected" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: preserve protection for existing production environments.
UPDATE "Environment"
SET "isProtected" = true
WHERE lower("name") IN ('production', 'prod')
   OR lower("label") IN ('production', 'prod');

UPDATE "WorkspaceEnvironment"
SET "isProtected" = true
WHERE lower("name") IN ('production', 'prod')
   OR lower("label") IN ('production', 'prod');
