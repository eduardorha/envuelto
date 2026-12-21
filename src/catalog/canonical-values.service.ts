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

  /**
   * Versión por lotes de `upsert`: agrupa las consultas por definición y valor
   * para reducir el número de operaciones dentro de la transacción.
   */
  async upsertMany(
    client: AuditDbClient,
    environmentId: string,
    entries: Array<{ key: string; encryptedValue: string; fingerprint: string }>,
  ): Promise<void> {
    if (!entries.length) return;
    const keys = [...new Set(entries.map((entry) => entry.key))];

    const definitions = await client.environmentVariableDefinition.findMany({
      where: { key: { in: keys } },
      select: { id: true, key: true },
    });
    const definitionByKey = new Map(definitions.map((definition) => [definition.key, definition.id]));
    for (const key of keys) {
      if (definitionByKey.has(key)) continue;
      const created = await client.environmentVariableDefinition.create({ data: { key } });
      definitionByKey.set(key, created.id);
    }

    const definitionIds = [...definitionByKey.values()];
    const existingValues = await client.environmentVariableValue.findMany({
      where: { environmentId, definitionId: { in: definitionIds } },
      select: { definitionId: true },
    });
    const existingDefinitionIds = new Set(existingValues.map((value) => value.definitionId));

    const toCreate = entries.filter((entry) => !existingDefinitionIds.has(definitionByKey.get(entry.key)!));
    if (toCreate.length) {
      await client.environmentVariableValue.createMany({
        data: toCreate.map((entry) => ({
          definitionId: definitionByKey.get(entry.key)!,
          environmentId,
          encryptedValue: entry.encryptedValue,
          valueFingerprint: entry.fingerprint,
        })),
      });
    }

    for (const entry of entries) {
      const definitionId = definitionByKey.get(entry.key)!;
      if (!existingDefinitionIds.has(definitionId)) continue;
      await client.environmentVariableValue.update({
        where: { definitionId_environmentId: { definitionId, environmentId } },
        data: { encryptedValue: entry.encryptedValue, valueFingerprint: entry.fingerprint },
      });
    }
  }

  async ensureDefinition(client: AuditDbClient, _projectId: string, key: string) {
    return client.environmentVariableDefinition.upsert({
      where: { key },
      update: {},
      create: { key },
    });
  }
}
