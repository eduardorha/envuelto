-- DropIndex
DROP INDEX "IntegrationConfig_type_key";

-- AlterTable
ALTER TABLE "IntegrationConfig" ADD COLUMN "description" TEXT;

-- CreateTable
CREATE TABLE "IntegrationTarget" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "integrationId" TEXT NOT NULL,
    "scopeType" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "projectId" TEXT,
    "environmentId" TEXT,
    "config" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "IntegrationTarget_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "IntegrationConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "IntegrationTarget_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "IntegrationTarget_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "IntegrationRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "integrationId" TEXT,
    "targetId" TEXT,
    "operation" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "projectId" TEXT,
    "environmentId" TEXT,
    "versionId" TEXT,
    "requestedById" TEXT NOT NULL,
    "destination" TEXT,
    "errorMessage" TEXT,
    "metadata" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    CONSTRAINT "IntegrationRun_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "IntegrationConfig" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "IntegrationRun_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "IntegrationTarget" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "IntegrationRun_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "IntegrationTarget_projectId_environmentId_idx" ON "IntegrationTarget"("projectId", "environmentId");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationTarget_integrationId_scopeKey_key" ON "IntegrationTarget"("integrationId", "scopeKey");

-- CreateIndex
CREATE INDEX "IntegrationRun_integrationId_createdAt_idx" ON "IntegrationRun"("integrationId", "createdAt");

-- CreateIndex
CREATE INDEX "IntegrationRun_projectId_environmentId_createdAt_idx" ON "IntegrationRun"("projectId", "environmentId", "createdAt");

-- CreateIndex
CREATE INDEX "IntegrationRun_status_createdAt_idx" ON "IntegrationRun"("status", "createdAt");

-- CreateIndex
CREATE INDEX "IntegrationConfig_type_isActive_idx" ON "IntegrationConfig"("type", "isActive");
