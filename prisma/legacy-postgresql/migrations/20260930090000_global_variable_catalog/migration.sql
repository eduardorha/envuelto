-- Merge project-scoped definitions with the same key into one global definition.
CREATE TEMP TABLE "_EnvironmentVariableDefinitionMap" AS
SELECT
  id,
  first_value(id) OVER (PARTITION BY key ORDER BY "createdAt", id) AS "canonicalId"
FROM "EnvironmentVariableDefinition";

UPDATE "EnvironmentVariableValue" AS value
SET "definitionId" = map."canonicalId"
FROM "_EnvironmentVariableDefinitionMap" AS map
WHERE value."definitionId" = map.id
  AND map.id <> map."canonicalId";

DELETE FROM "EnvironmentVariableDefinition" AS definition
USING "_EnvironmentVariableDefinitionMap" AS map
WHERE definition.id = map.id
  AND map.id <> map."canonicalId";

DROP TABLE "_EnvironmentVariableDefinitionMap";

-- Global catalog audit entries do not belong to a project.
ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_projectId_fkey";
ALTER TABLE "AuditLog" ALTER COLUMN "projectId" DROP NOT NULL;
ALTER TABLE "AuditLog"
  ADD CONSTRAINT "AuditLog_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EnvironmentVariableDefinition" DROP CONSTRAINT "EnvironmentVariableDefinition_projectId_fkey";
DROP INDEX "EnvironmentVariableDefinition_projectId_isRequired_isActive_idx";
DROP INDEX "EnvironmentVariableDefinition_projectId_key_key";
ALTER TABLE "EnvironmentVariableDefinition" DROP COLUMN "projectId";
CREATE UNIQUE INDEX "EnvironmentVariableDefinition_key_key" ON "EnvironmentVariableDefinition"("key");
CREATE INDEX "EnvironmentVariableDefinition_isRequired_isActive_idx" ON "EnvironmentVariableDefinition"("isRequired", "isActive");
