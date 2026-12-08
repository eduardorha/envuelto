import { PrismaClient } from '@prisma/client';
import { CryptoService } from '../src/security/crypto.service';

const prisma = new PrismaClient();
const crypto = new CryptoService({ getOrThrow: () => process.env.MASTER_ENCRYPTION_KEY ?? '' } as never);

async function main(): Promise<void> {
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
