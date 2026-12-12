-- CreateTable
CREATE TABLE "WorkspaceEnvironment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkspaceEnvironment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "WorkspaceEnvironment_workspaceId_idx" ON "WorkspaceEnvironment"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceEnvironment_workspaceId_name_key" ON "WorkspaceEnvironment"("workspaceId", "name");

-- RedefineIndex
DROP INDEX "Favorite_userId_type_workspaceId_unique";
CREATE UNIQUE INDEX "Favorite_userId_type_workspaceId_key" ON "Favorite"("userId", "type", "workspaceId");

-- RedefineIndex
DROP INDEX "Favorite_userId_type_projectId_unique";
CREATE UNIQUE INDEX "Favorite_userId_type_projectId_key" ON "Favorite"("userId", "type", "projectId");

-- Backfill: create workspace templates from the union of existing project environments.
INSERT INTO "WorkspaceEnvironment" ("id", "workspaceId", "name", "label", "position", "createdAt", "updatedAt")
SELECT lower(hex(randomblob(12))), w."id", e."name", MIN(e."label"), MIN(e."position"),
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "Workspace" w
JOIN "Project" p ON p."workspaceId" = w."id"
JOIN "Environment" e ON e."projectId" = p."id"
GROUP BY w."id", e."name";

-- Backfill: every workspace gets the three default environment templates.
INSERT INTO "WorkspaceEnvironment" ("id", "workspaceId", "name", "label", "position", "createdAt", "updatedAt")
SELECT lower(hex(randomblob(12))), w."id", 'develop', 'Develop', 0,
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "Workspace" w
WHERE NOT EXISTS (
  SELECT 1 FROM "WorkspaceEnvironment" we WHERE we."workspaceId" = w."id" AND we."name" = 'develop'
);

INSERT INTO "WorkspaceEnvironment" ("id", "workspaceId", "name", "label", "position", "createdAt", "updatedAt")
SELECT lower(hex(randomblob(12))), w."id", 'staging', 'Staging', 1,
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "Workspace" w
WHERE NOT EXISTS (
  SELECT 1 FROM "WorkspaceEnvironment" we WHERE we."workspaceId" = w."id" AND we."name" = 'staging'
);

INSERT INTO "WorkspaceEnvironment" ("id", "workspaceId", "name", "label", "position", "createdAt", "updatedAt")
SELECT lower(hex(randomblob(12))), w."id", 'production', 'Production', 2,
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "Workspace" w
WHERE NOT EXISTS (
  SELECT 1 FROM "WorkspaceEnvironment" we WHERE we."workspaceId" = w."id" AND we."name" = 'production'
);

-- Backfill: apply every workspace template to all projects that don't have it yet.
INSERT INTO "Environment" ("id", "projectId", "name", "label", "position", "createdAt", "updatedAt")
SELECT lower(hex(randomblob(12))), p."id", we."name", we."label", we."position",
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER),
       CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
FROM "WorkspaceEnvironment" we
JOIN "Project" p ON p."workspaceId" = we."workspaceId"
WHERE NOT EXISTS (
  SELECT 1 FROM "Environment" e WHERE e."projectId" = p."id" AND e."name" = we."name"
);
