-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN "previousHash" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN "chainHash" TEXT;

-- Create index for chain verification queries
CREATE INDEX IF NOT EXISTS "AuditLog_chainHash_idx" ON "AuditLog"("chainHash");
CREATE INDEX IF NOT EXISTS "AuditLog_previousHash_idx" ON "AuditLog"("previousHash");
