-- CreateTable
CREATE TABLE "EnvironmentVariableDefinition" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT,
    "isRequired" BOOLEAN NOT NULL DEFAULT false,
    "isSensitive" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EnvironmentVariableDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvironmentVariableValue" (
    "id" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "encryptedValue" TEXT NOT NULL,
    "valueFingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EnvironmentVariableValue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EnvironmentVariableDefinition_projectId_isRequired_isActive_idx" ON "EnvironmentVariableDefinition"("projectId", "isRequired", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "EnvironmentVariableDefinition_projectId_key_key" ON "EnvironmentVariableDefinition"("projectId", "key");

-- CreateIndex
CREATE INDEX "EnvironmentVariableValue_environmentId_updatedAt_idx" ON "EnvironmentVariableValue"("environmentId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "EnvironmentVariableValue_definitionId_environmentId_key" ON "EnvironmentVariableValue"("definitionId", "environmentId");

-- AddForeignKey
ALTER TABLE "EnvironmentVariableDefinition" ADD CONSTRAINT "EnvironmentVariableDefinition_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvironmentVariableValue" ADD CONSTRAINT "EnvironmentVariableValue_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "EnvironmentVariableDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvironmentVariableValue" ADD CONSTRAINT "EnvironmentVariableValue_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
