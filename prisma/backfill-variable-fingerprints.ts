import { PrismaClient } from '@prisma/client';
import { CryptoService } from '../src/security/crypto.service';

const prisma = new PrismaClient();
const crypto = new CryptoService({ getOrThrow: () => process.env.MASTER_ENCRYPTION_KEY ?? '' } as never);
const batchSize = 500;

async function main(): Promise<void> {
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
