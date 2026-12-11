import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from '../security/crypto.service';

export interface KeyUsageCount {
  keyId: string;
  count: number;
}

@Injectable()
export class KeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async getStatus(): Promise<{
    provider: string;
    ready: boolean;
    currentKeyId: string;
    keyIds: string[];
    total: number;
    pending: number;
    usage: KeyUsageCount[];
  }> {
    const status = this.crypto.keyStatus();
    const values = await this.encryptedValues();
    const counts = new Map<string, number>();
    let pending = 0;

    for (const value of values) {
      const keyId = this.crypto.payloadKeyId(value);
      counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
      if (keyId === 'legacy' || keyId === 'invalid' || keyId !== status.currentKeyId) {
        pending += 1;
      }
    }

    return {
      provider: status.provider,
      ready: this.crypto.isReady(),
      currentKeyId: status.currentKeyId,
      keyIds: status.keyIds,
      total: values.length,
      pending,
      usage: [...counts.entries()]
        .map(([keyId, count]) => ({ keyId, count }))
        .sort((left, right) => left.keyId.localeCompare(right.keyId)),
    };
  }

  private async encryptedValues(): Promise<string[]> {
    const [envVars, envVarValues, versionItems, importEntries, integrations, changeItems, users, sso] =
      await Promise.all([
        this.prisma.environmentVariable.findMany({ select: { encryptedValue: true } }),
        this.prisma.environmentVariableValue.findMany({ select: { encryptedValue: true } }),
        this.prisma.environmentVersionItem.findMany({ select: { encryptedValue: true } }),
        this.prisma.envImportEntry.findMany({ select: { encryptedValue: true } }),
        this.prisma.integrationConfig.findMany({ select: { encryptedConfig: true } }),
        this.prisma.changeRequestItem.findMany({
          where: { encryptedValue: { not: null } },
          select: { encryptedValue: true },
        }),
        this.prisma.user.findMany({
          select: { mfaSecretEncrypted: true, mfaPendingSecretEncrypted: true },
        }),
        this.prisma.ssoConfig.findMany({ select: { clientSecretEncrypted: true } }),
      ]);

    return [
      ...envVars.map((row) => row.encryptedValue),
      ...envVarValues.map((row) => row.encryptedValue),
      ...versionItems.map((row) => row.encryptedValue),
      ...importEntries.map((row) => row.encryptedValue),
      ...integrations.map((row) => row.encryptedConfig),
      ...changeItems
        .map((row) => row.encryptedValue)
        .filter((value): value is string => typeof value === 'string'),
      ...users.flatMap((row) =>
        [row.mfaSecretEncrypted, row.mfaPendingSecretEncrypted].filter(
          (value): value is string => typeof value === 'string',
        ),
      ),
      ...sso
        .map((row) => row.clientSecretEncrypted)
        .filter((value): value is string => typeof value === 'string'),
    ];
  }
}
