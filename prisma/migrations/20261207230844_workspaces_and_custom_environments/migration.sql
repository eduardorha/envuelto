/*
  Warnings:

  - Added the required column `label` to the `Environment` table without a default value. This is not possible if the table is not empty.

*/
-- CreateTable
CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateDefaultWorkspace
INSERT INTO "Workspace" ("id", "name", "slug", "description", "updatedAt")
VALUES (
    'workspace-general',
    'General',
    'general',
    'Espacio de trabajo creado durante la migración para conservar los proyectos existentes.',
    CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Environment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Environment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Environment" ("createdAt", "id", "name", "label", "position", "projectId", "updatedAt")
SELECT
    "createdAt",
    "id",
    lower("name"),
    CASE lower("name")
        WHEN 'develop' THEN 'Develop'
        WHEN 'staging' THEN 'Staging'
        WHEN 'production' THEN 'Production'
        ELSE lower("name")
    END,
    CASE lower("name")
        WHEN 'develop' THEN 0
        WHEN 'staging' THEN 1
        WHEN 'production' THEN 2
        ELSE 3
    END,
    "projectId",
    "updatedAt"
FROM "Environment";
DROP TABLE "Environment";
ALTER TABLE "new_Environment" RENAME TO "Environment";
CREATE INDEX "Environment_projectId_idx" ON "Environment"("projectId");
CREATE UNIQUE INDEX "Environment_projectId_name_key" ON "Environment"("projectId", "name");
CREATE TABLE "new_Project" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Project_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Project" ("createdAt", "description", "id", "name", "slug", "updatedAt", "workspaceId")
SELECT "createdAt", "description", "id", "name", "slug", "updatedAt", (SELECT "id" FROM "Workspace" WHERE "slug" = 'general')
FROM "Project";
DROP TABLE "Project";
ALTER TABLE "new_Project" RENAME TO "Project";
CREATE UNIQUE INDEX "Project_slug_key" ON "Project"("slug");
CREATE INDEX "Project_workspaceId_idx" ON "Project"("workspaceId");
CREATE INDEX "Project_name_idx" ON "Project"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "Workspace_slug_key" ON "Workspace"("slug");

-- CreateIndex
CREATE INDEX "Workspace_name_idx" ON "Workspace"("name");

-- NormalizeCustomEnvironmentNames
UPDATE "CatalogRule"
SET "environmentName" = lower("environmentName")
WHERE "environmentName" IS NOT NULL;

UPDATE "CatalogRule"
SET "configuration" = replace(
    replace(
        replace("configuration", '"DEVELOP"', '"develop"'),
        '"STAGING"', '"staging"'
    ),
    '"PRODUCTION"', '"production"'
)
WHERE "type" = 'ALLOWED_ENVIRONMENT' AND "configuration" IS NOT NULL;
