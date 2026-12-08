-- AlterTable
ALTER TABLE "EnvironmentVariable" ADD COLUMN "valueFingerprint" TEXT;

-- CreateIndex
CREATE INDEX "EnvironmentVariable_environmentId_valueFingerprint_idx" ON "EnvironmentVariable"("environmentId", "valueFingerprint");
