-- Drop existing non-unique indexes
DROP INDEX IF EXISTS "Favorite_userId_type_projectId_idx";
DROP INDEX IF EXISTS "Favorite_userId_type_workspaceId_idx";

-- Create unique indexes (Prisma @@unique maps to UNIQUE INDEX in SQLite)
CREATE UNIQUE INDEX "Favorite_userId_type_projectId_unique" ON "Favorite"("userId", "type", "projectId");
CREATE UNIQUE INDEX "Favorite_userId_type_workspaceId_unique" ON "Favorite"("userId", "type", "workspaceId");
