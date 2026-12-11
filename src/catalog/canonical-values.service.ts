import { Injectable } from '@nestjs/common';
import type { PrismaClient } from '../prisma/client';
import { AuditDbClient } from '../audit/audit.service';

@Injectable()
export class CanonicalValuesService {
  async upsert(client: AuditDbClient, _projectId: string, environmentId: string, key: string, encryptedValue: string, fingerprint: string): Promise<void> {
    const definition = await client.environmentVariableDefinition.upsert({
      where: { key },
      update: {},
      create: { key },
    });
    await client.environmentVariableValue.upsert({
      where: { definitionId_environmentId: { definitionId: definition.id, environmentId } },
      update: { encryptedValue, valueFingerprint: fingerprint },
      create: { definitionId: definition.id, environmentId, encryptedValue, valueFingerprint: fingerprint },
    });
  }

  async ensureDefinition(client: AuditDbClient, _projectId: string, key: string) {
    return client.environmentVariableDefinition.upsert({
      where: { key },
      update: {},
      create: { key },
    });
  }
}
