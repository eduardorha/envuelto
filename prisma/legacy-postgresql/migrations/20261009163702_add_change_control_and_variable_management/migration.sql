-- CreateEnum
CREATE TYPE "ProjectRole" AS ENUM ('VIEWER', 'EDITOR', 'OPERATOR', 'APPROVER', 'PROJECT_ADMIN');

-- CreateEnum
CREATE TYPE "ChangeRequestStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'APPLIED', 'CANCELLED', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "ChangeOperationType" AS ENUM ('IMPORT', 'CREATE', 'UPDATE', 'DELETE', 'BULK_UPDATE', 'BULK_DELETE', 'BULK_TAG', 'BULK_COPY');

-- CreateEnum
CREATE TYPE "ChangeItemAction" AS ENUM ('CREATE', 'UPDATE', 'DELETE', 'TAG_ADD', 'TAG_REMOVE', 'COPY');

-- CreateEnum
CREATE TYPE "CatalogRuleType" AS ENUM ('REQUIRED', 'NON_EMPTY', 'ALLOWED_ENVIRONMENT');

-- CreateEnum
CREATE TYPE "CatalogRuleSeverity" AS ENUM ('WARNING');

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "afterFingerprint" TEXT,
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "beforeFingerprint" TEXT,
ADD COLUMN     "changeRequestId" TEXT,
ADD COLUMN     "ipAddress" TEXT,
ADD COLUMN     "requestId" TEXT,
ADD COLUMN     "result" TEXT,
ADD COLUMN     "userAgent" TEXT;

-- AlterTable
ALTER TABLE "EnvImport" ADD COLUMN     "changeRequestId" TEXT;

-- AlterTable
ALTER TABLE "ProjectMember" ADD COLUMN     "role" "ProjectRole" NOT NULL DEFAULT 'EDITOR';

-- CreateTable
CREATE TABLE "EnvironmentChangePolicy" (
    "id" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "requireApproval" BOOLEAN NOT NULL DEFAULT false,
    "allowAdminSelfApproval" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EnvironmentChangePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeRequest" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "operationType" "ChangeOperationType" NOT NULL,
    "status" "ChangeRequestStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "summary" JSONB,
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "appliedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeRequestItem" (
    "id" TEXT NOT NULL,
    "changeRequestId" TEXT NOT NULL,
    "variableId" TEXT,
    "key" TEXT NOT NULL,
    "action" "ChangeItemAction" NOT NULL,
    "encryptedValue" TEXT,
    "sourceEnvironmentId" TEXT,
    "metadata" JSONB,

    CONSTRAINT "ChangeRequestItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogRule" (
    "id" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "type" "CatalogRuleType" NOT NULL,
    "projectId" TEXT,
    "environmentName" "EnvironmentName",
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "severity" "CatalogRuleSeverity" NOT NULL DEFAULT 'WARNING',
    "configuration" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectTag" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvironmentVariableTag" (
    "variableId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnvironmentVariableTag_pkey" PRIMARY KEY ("variableId","tagId")
);

-- CreateIndex
CREATE UNIQUE INDEX "EnvironmentChangePolicy_environmentId_key" ON "EnvironmentChangePolicy"("environmentId");

-- CreateIndex
CREATE INDEX "ChangeRequest_projectId_status_idx" ON "ChangeRequest"("projectId", "status");

-- CreateIndex
CREATE INDEX "ChangeRequest_environmentId_status_idx" ON "ChangeRequest"("environmentId", "status");

-- CreateIndex
CREATE INDEX "ChangeRequest_requestedById_createdAt_idx" ON "ChangeRequest"("requestedById", "createdAt");

-- CreateIndex
CREATE INDEX "ChangeRequest_createdAt_idx" ON "ChangeRequest"("createdAt");

-- CreateIndex
CREATE INDEX "ChangeRequest_status_expiresAt_idx" ON "ChangeRequest"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "ChangeRequestItem_changeRequestId_idx" ON "ChangeRequestItem"("changeRequestId");

-- CreateIndex
CREATE INDEX "ChangeRequestItem_changeRequestId_key_idx" ON "ChangeRequestItem"("changeRequestId", "key");

-- CreateIndex
CREATE INDEX "CatalogRule_definitionId_enabled_idx" ON "CatalogRule"("definitionId", "enabled");

-- CreateIndex
CREATE INDEX "CatalogRule_projectId_enabled_idx" ON "CatalogRule"("projectId", "enabled");

-- CreateIndex
CREATE INDEX "ProjectTag_projectId_idx" ON "ProjectTag"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectTag_projectId_name_key" ON "ProjectTag"("projectId", "name");

-- CreateIndex
CREATE INDEX "EnvironmentVariableTag_tagId_idx" ON "EnvironmentVariableTag"("tagId");

-- CreateIndex
CREATE INDEX "AuditLog_requestId_idx" ON "AuditLog"("requestId");

-- CreateIndex
CREATE INDEX "AuditLog_changeRequestId_createdAt_idx" ON "AuditLog"("changeRequestId", "createdAt");

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_changeRequestId_fkey" FOREIGN KEY ("changeRequestId") REFERENCES "ChangeRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvImport" ADD CONSTRAINT "EnvImport_changeRequestId_fkey" FOREIGN KEY ("changeRequestId") REFERENCES "ChangeRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvironmentChangePolicy" ADD CONSTRAINT "EnvironmentChangePolicy_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequest" ADD CONSTRAINT "ChangeRequest_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeRequestItem" ADD CONSTRAINT "ChangeRequestItem_changeRequestId_fkey" FOREIGN KEY ("changeRequestId") REFERENCES "ChangeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogRule" ADD CONSTRAINT "CatalogRule_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "EnvironmentVariableDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogRule" ADD CONSTRAINT "CatalogRule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTag" ADD CONSTRAINT "ProjectTag_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTag" ADD CONSTRAINT "ProjectTag_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvironmentVariableTag" ADD CONSTRAINT "EnvironmentVariableTag_variableId_fkey" FOREIGN KEY ("variableId") REFERENCES "EnvironmentVariable"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvironmentVariableTag" ADD CONSTRAINT "EnvironmentVariableTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "ProjectTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvironmentVariableTag" ADD CONSTRAINT "EnvironmentVariableTag_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: existing members keep EDITOR capabilities (column default already EDITOR).
UPDATE "ProjectMember" SET "role" = 'EDITOR';

-- Backfill: oldest member of each project becomes PROJECT_ADMIN.
UPDATE "ProjectMember" AS pm
SET "role" = 'PROJECT_ADMIN'
FROM (
    SELECT DISTINCT ON ("projectId") "projectId", "userId"
    FROM "ProjectMember"
    ORDER BY "projectId", "createdAt" ASC, "userId" ASC
) AS oldest
WHERE pm."projectId" = oldest."projectId"
  AND pm."userId" = oldest."userId";
