import { PrismaClient } from '../src/prisma/client';
import { createCryptoFromEnv } from '../scripts/crypto-env';
import { createPrismaClient } from '../src/prisma/create-client';

const prisma = createPrismaClient();
const batchSize = 500;

async function main(): Promise<void> {
  const crypto = await createCryptoFromEnv();
  let cursor: string | undefined;
  let processed = 0;

  while (true) {
    const variables = await prisma.environmentVariable.findMany({
      where: { valueFingerprint: null },
      select: { id: true, encryptedValue: true },
      orderBy: { id: 'asc' },
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (!variables.length) break;

    for (const variable of variables) {
      const valueFingerprint = crypto.fingerprint(crypto.decrypt(variable.encryptedValue));
      await prisma.environmentVariable.update({ where: { id: variable.id }, data: { valueFingerprint } });
      processed += 1;
    }
    cursor = variables[variables.length - 1].id;
  }

  console.log(`Environment variable fingerprint backfill completed: ${processed} variables`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
