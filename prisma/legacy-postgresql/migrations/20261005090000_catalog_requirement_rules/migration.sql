-- CreateEnum
CREATE TYPE "CatalogRequiredMode" AS ENUM ('NONE', 'ALL', 'SPECIFIC');

-- Replace the legacy global boolean with an explicit requirement mode.
ALTER TABLE "EnvironmentVariableDefinition"
  ADD COLUMN "requiredMode" "CatalogRequiredMode" NOT NULL DEFAULT 'NONE';

UPDATE "EnvironmentVariableDefinition"
SET "requiredMode" = CASE WHEN "isRequired" THEN 'ALL'::"CatalogRequiredMode" ELSE 'NONE'::"CatalogRequiredMode" END;

DROP INDEX "EnvironmentVariableDefinition_isRequired_isActive_idx";
ALTER TABLE "EnvironmentVariableDefinition" DROP COLUMN "isRequired";
CREATE INDEX "EnvironmentVariableDefinition_requiredMode_isActive_idx"
  ON "EnvironmentVariableDefinition"("requiredMode", "isActive");

-- Projects explicitly selected as required when the mode is SPECIFIC.
CREATE TABLE "EnvironmentVariableDefinitionProject" (
    "definitionId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "EnvironmentVariableDefinitionProject_pkey" PRIMARY KEY ("definitionId", "projectId")
);

CREATE INDEX "EnvironmentVariableDefinitionProject_projectId_idx"
  ON "EnvironmentVariableDefinitionProject"("projectId");

ALTER TABLE "EnvironmentVariableDefinitionProject"
  ADD CONSTRAINT "EnvironmentVariableDefinitionProject_definitionId_fkey"
  FOREIGN KEY ("definitionId") REFERENCES "EnvironmentVariableDefinition"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EnvironmentVariableDefinitionProject"
  ADD CONSTRAINT "EnvironmentVariableDefinitionProject_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
