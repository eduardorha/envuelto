import { PrismaClient } from '../src/prisma/client';
import { createCryptoFromEnv } from '../scripts/crypto-env';
import { createPrismaClient } from '../src/prisma/create-client';

const prisma = createPrismaClient();

async function main(): Promise<void> {
  const crypto = await createCryptoFromEnv();
  const variables = await prisma.environmentVariable.findMany({ include: { environment: true } });
  for (const variable of variables) {
    const definition = await prisma.environmentVariableDefinition.upsert({
      where: { key: variable.key },
      update: {}, create: { key: variable.key },
    });
    const value = crypto.decrypt(variable.encryptedValue);
    await prisma.environmentVariableValue.upsert({
      where: { definitionId_environmentId: { definitionId: definition.id, environmentId: variable.environmentId } },
      update: { encryptedValue: variable.encryptedValue, valueFingerprint: crypto.fingerprint(value) },
      create: { definitionId: definition.id, environmentId: variable.environmentId, encryptedValue: variable.encryptedValue, valueFingerprint: crypto.fingerprint(value) },
    });
  }
  console.log(`Catalog backfill completed: ${variables.length} variables`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
