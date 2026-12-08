-- CreateTable
CREATE TABLE "Microservice" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Microservice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Microservice_projectId_environmentId_idx" ON "Microservice"("projectId", "environmentId");

-- CreateIndex
CREATE INDEX "Microservice_projectId_slug_idx" ON "Microservice"("projectId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "Microservice_projectId_environmentId_name_key" ON "Microservice"("projectId", "environmentId", "name");

-- AddForeignKey
ALTER TABLE "Microservice" ADD CONSTRAINT "Microservice_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Microservice" ADD CONSTRAINT "Microservice_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
