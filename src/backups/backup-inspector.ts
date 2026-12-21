import { Injectable } from '@nestjs/common';
import { PrismaClient } from '../prisma/client';
import { createPrismaClient } from '../prisma/create-client';
import { open, stat } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CryptoService } from '../security/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { backupMaxSizeBytes, backupMaxSizeMb, sqlIdentifier, sqliteUrl } from './backup-paths';
import { BackupCount, BackupInspection } from './backup.types';

export interface SchemaSnapshot {
  tables: string[];
  columns: Record<string, string[]>;
}

const TABLE_LABELS: Record<string, string> = {
  User: 'backups.tables.User',
  Workspace: 'backups.tables.Workspace',
  Project: 'backups.tables.Project',
  ProjectMember: 'backups.tables.ProjectMember',
  Environment: 'backups.tables.Environment',
  EnvironmentVariable: 'backups.tables.EnvironmentVariable',
  EnvironmentVariableValue: 'backups.tables.EnvironmentVariableValue',
  EnvironmentVariableDefinition: 'backups.tables.EnvironmentVariableDefinition',
  EnvironmentVariableDefinitionProject: 'backups.tables.EnvironmentVariableDefinitionProject',
  EnvironmentVariableTag: 'backups.tables.EnvironmentVariableTag',
  EnvironmentChangePolicy: 'backups.tables.EnvironmentChangePolicy',
  EnvironmentVersion: 'backups.tables.EnvironmentVersion',
  EnvironmentVersionItem: 'backups.tables.EnvironmentVersionItem',
  AuditLog: 'backups.tables.AuditLog',
  IntegrationConfig: 'backups.tables.IntegrationConfig',
  IntegrationTarget: 'backups.tables.IntegrationTarget',
  IntegrationRun: 'backups.tables.IntegrationRun',
  Microservice: 'backups.tables.Microservice',
  ProjectTag: 'backups.tables.ProjectTag',
  ChangeRequest: 'backups.tables.ChangeRequest',
  ChangeRequestItem: 'backups.tables.ChangeRequestItem',
  EnvImport: 'backups.tables.EnvImport',
  EnvImportEntry: 'backups.tables.EnvImportEntry',
  DeliveryRecord: 'backups.tables.DeliveryRecord',
  CatalogRule: 'backups.tables.CatalogRule',
  MfaRecoveryCode: 'backups.tables.MfaRecoveryCode',
  MfaChallenge: 'backups.tables.MfaChallenge',
  ExternalIdentity: 'backups.tables.ExternalIdentity',
  SsoConfig: 'backups.tables.SsoConfig',
  SsoLoginState: 'backups.tables.SsoLoginState',
};

const COUNT_ORDER = [
  'User',
  'Workspace',
  'Project',
  'ProjectMember',
  'Environment',
  'EnvironmentVariable',
  'EnvironmentVariableValue',
  'EnvironmentVariableDefinition',
  'EnvironmentVariableDefinitionProject',
  'EnvironmentVariableTag',
  'EnvironmentChangePolicy',
  'EnvironmentVersion',
  'EnvironmentVersionItem',
  'AuditLog',
  'IntegrationConfig',
  'IntegrationTarget',
  'IntegrationRun',
  'Microservice',
  'ProjectTag',
  'ChangeRequest',
  'ChangeRequestItem',
  'EnvImport',
  'EnvImportEntry',
  'DeliveryRecord',
  'CatalogRule',
  'MfaRecoveryCode',
  'ExternalIdentity',
  'SsoConfig',
];

const ENCRYPTED_COLUMNS: Array<[string, string]> = [
  ['EnvironmentVariable', 'encryptedValue'],
  ['EnvironmentVersionItem', 'encryptedValue'],
  ['EnvImportEntry', 'encryptedValue'],
  ['EnvironmentVariableValue', 'encryptedValue'],
  ['ChangeRequestItem', 'encryptedValue'],
  ['IntegrationConfig', 'encryptedConfig'],
  ['User', 'mfaSecretEncrypted'],
  ['User', 'mfaPendingSecretEncrypted'],
  ['SsoConfig', 'clientSecretEncrypted'],
];

const SQLITE_HEADER = 'SQLite format 3\u0000';

/**
 * Inspección y validación de respaldos: integridad SQLite, migraciones,
 * esquema, conteos, muestras cifradas y orden de tablas por FKs.
 * No modifica la base de datos actual.
 */
@Injectable()
export class BackupInspector {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  createFailedInspection(
    fileName: string,
    sizeBytes: number,
    encrypted: boolean,
    message: string,
  ): BackupInspection {
    const expectedMigrations = this.expectedMigrationNames();
    return {
      fileName,
      sizeBytes,
      sizeLabel: formatBytes(sizeBytes),
      modifiedAt: new Date().toISOString(),
      encrypted,
      migrationName: 'Desconocida',
      expectedMigrationName:
        expectedMigrations && expectedMigrations.length
          ? expectedMigrations[expectedMigrations.length - 1]
          : 'Desconocida',
      schemaMatches: false,
      keyVerified: false,
      encryptedSampleCount: 0,
      adminEmails: [],
      counts: [],
      errors: [message],
      warnings: [],
    };
  }

  async inspectFile(
    filePath: string,
    fileName: string,
    reportedSize: number,
    actorEmail?: string,
    options: {
      encrypted?: boolean;
      displaySize?: number;
      displayModifiedAt?: string;
    } = {},
  ): Promise<BackupInspection> {
    const displaySize = options.displaySize ?? reportedSize;
    const expectedMigrations = this.expectedMigrationNames();
    const inspection: BackupInspection = {
      fileName,
      sizeBytes: displaySize,
      sizeLabel: formatBytes(displaySize),
      modifiedAt: options.displayModifiedAt ?? new Date().toISOString(),
      encrypted: options.encrypted ?? false,
      migrationName: 'Desconocida',
      expectedMigrationName:
        expectedMigrations && expectedMigrations.length
          ? expectedMigrations[expectedMigrations.length - 1]
          : 'Desconocida',
      schemaMatches: false,
      keyVerified: false,
      encryptedSampleCount: 0,
      adminEmails: [],
      counts: [],
      errors: [],
      warnings: [],
    };

    let fileInfo;
    try {
      fileInfo = await stat(filePath);
    } catch {
      inspection.errors.push('No se pudo leer el archivo de respaldo.');
      return inspection;
    }
    if (options.displaySize === undefined) {
      inspection.sizeBytes = fileInfo.size;
      inspection.sizeLabel = formatBytes(fileInfo.size);
    }
    inspection.modifiedAt = options.displayModifiedAt ?? fileInfo.mtime.toISOString();

    if (fileInfo.size <= 0) {
      inspection.errors.push('El archivo de respaldo está vacío.');
      return inspection;
    }
    if (Math.max(fileInfo.size, displaySize) > backupMaxSizeBytes()) {
      inspection.errors.push(`El respaldo supera el tamaño máximo permitido de ${backupMaxSizeMb()} MB.`);
      return inspection;
    }

    let header: Buffer;
    try {
      const handle = await open(filePath, 'r');
      try {
        header = Buffer.alloc(16);
        await handle.read(header, 0, 16, 0);
      } finally {
        await handle.close();
      }
    } catch {
      inspection.errors.push('No se pudo leer el encabezado del archivo.');
      return inspection;
    }
    if (header.toString('latin1') !== SQLITE_HEADER) {
      inspection.errors.push('El archivo no es un respaldo SQLite válido de ENVuelto.');
      return inspection;
    }

    if (!expectedMigrations) {
      inspection.errors.push('No se pudieron leer las migraciones esperadas de la aplicación.');
    } else if (!expectedMigrations.length) {
      inspection.errors.push('No hay migraciones de referencia disponibles para validar el respaldo.');
    }

    const client = createPrismaClient(sqliteUrl(filePath));
    try {
      const integrity = await client.$queryRawUnsafe<Array<Record<string, unknown>>>('PRAGMA integrity_check');
      const integrityValue = integrity[0] ? Object.values(integrity[0])[0] : undefined;
      if (integrity.length !== 1 || String(integrityValue).toLowerCase() !== 'ok') {
        inspection.errors.push('La verificación de integridad de SQLite falló. El archivo puede estar dañado.');
        return inspection;
      }

      const foreignKeyIssues = await client.$queryRawUnsafe<Array<Record<string, unknown>>>('PRAGMA foreign_key_check');
      if (foreignKeyIssues.length) {
        inspection.errors.push('El respaldo contiene referencias entre tablas inválidas.');
        return inspection;
      }

      let uploadedMigrations: string[] = [];
      try {
        const rows = await client.$queryRawUnsafe<Array<{ migration_name: string }>>(
          'SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL ORDER BY "migration_name"',
        );
        uploadedMigrations = rows.map((row) => String(row.migration_name));
      } catch {
        inspection.errors.push('El archivo no contiene el historial de migraciones de ENVuelto.');
      }
      if (uploadedMigrations.length) {
        inspection.migrationName = uploadedMigrations[uploadedMigrations.length - 1];
        if (expectedMigrations && !this.sameList(uploadedMigrations, expectedMigrations)) {
          inspection.errors.push(
            `El respaldo pertenece a otra versión del esquema (${inspection.migrationName}). Esta instalación espera ${inspection.expectedMigrationName}.`,
          );
        }
      }

      const currentSchema = await this.readSchema(this.prisma);
      const uploadedSchema = await this.readSchema(client);
      inspection.schemaMatches = this.schemasEqual(currentSchema, uploadedSchema);
      if (!inspection.schemaMatches) {
        inspection.errors.push('La estructura de tablas del respaldo no coincide con la versión actual.');
      }

      if (inspection.schemaMatches) {
        inspection.counts = await this.countTables(client, uploadedSchema.tables);
        try {
          const admins = await client.$queryRawUnsafe<Array<{ email: string }>>(
            'SELECT "email" FROM "User" WHERE "role" = \'ADMIN\' AND "isActive" = 1 ORDER BY "email"',
          );
          inspection.adminEmails = admins.map((row) => String(row.email));
        } catch {
          inspection.errors.push('No se pudieron leer los administradores del respaldo.');
        }
        if (!inspection.adminEmails.length) {
          inspection.errors.push('El respaldo no contiene ningún administrador activo.');
        }

        const samples = await this.collectEncryptedSamples(client);
        inspection.encryptedSampleCount = samples.length;
        if (samples.length) {
          let invalid = 0;
          for (const value of samples) {
            try {
              this.crypto.decrypt(value);
            } catch {
              invalid += 1;
            }
          }
          inspection.keyVerified = invalid === 0;
          if (invalid > 0) {
            inspection.errors.push(
              'La MASTER_ENCRYPTION_KEY actual no puede descifrar los secretos del respaldo. Usa la misma clave con la que se creó.',
            );
          }
        } else {
          inspection.warnings.push(
            'El respaldo no contiene valores cifrados; no se pudo verificar la MASTER_ENCRYPTION_KEY.',
          );
        }
      }

      if (actorEmail && inspection.adminEmails.length && !inspection.adminEmails.includes(actorEmail)) {
        inspection.warnings.push(
          `Tu cuenta ${actorEmail} no aparece como administrador en el respaldo. Después de importar deberás iniciar sesión con una de las cuentas administradoras incluidas.`,
        );
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message.slice(0, 200) : 'error desconocido';
      inspection.errors.push(`No se pudo leer el respaldo: ${message}`);
    } finally {
      await client.$disconnect().catch(() => undefined);
    }

    if (!inspection.encrypted && !inspection.errors.length) {
      inspection.warnings.push(
        'Este respaldo no está cifrado: cualquiera con acceso al archivo puede leer los secretos. Crea un respaldo nuevo desde esta versión para cifrarlo.',
      );
    }

    return inspection;
  }

  private async countTables(client: PrismaClient, tables: string[]): Promise<BackupCount[]> {
    const counts: Record<string, number> = {};
    for (const table of tables) {
      if (table === 'Session' || table === 'MfaChallenge' || table === 'SsoLoginState') continue;
      try {
        const rows = await client.$queryRawUnsafe<Array<{ count: number | bigint }>>(
          `SELECT COUNT(*) AS "count" FROM ${sqlIdentifier(table)}`,
        );
        counts[table] = Number(rows[0]?.count ?? 0);
      } catch {
        counts[table] = 0;
      }
    }

    const ordered = [
      ...COUNT_ORDER.filter((table) => table in counts),
      ...Object.keys(counts)
        .filter((table) => !COUNT_ORDER.includes(table))
        .sort(),
    ];
    return ordered.map((table) => ({
      key: table,
      label: TABLE_LABELS[table] ?? table,
      value: counts[table],
    }));
  }

  private async collectEncryptedSamples(client: PrismaClient): Promise<string[]> {
    const samples: string[] = [];
    for (const [table, column] of ENCRYPTED_COLUMNS) {
      try {
        const rows = await client.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT ${sqlIdentifier(column)} AS "value" FROM ${sqlIdentifier(table)} WHERE ${sqlIdentifier(column)} IS NOT NULL LIMIT 5`,
        );
        for (const row of rows) {
          if (typeof row.value === 'string' && row.value.length) samples.push(row.value);
        }
      } catch {
        /* la tabla puede no existir en un esquema incompatible */
      }
    }
    return samples;
  }

  async readSchema(client: PrismaClient): Promise<SchemaSnapshot> {
    const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
      'SELECT "name" FROM "sqlite_master" WHERE "type" = \'table\' AND "name" NOT LIKE \'sqlite_%\' AND "name" != \'_prisma_migrations\' ORDER BY "name"',
    );
    const tables = rows.map((row) => String(row.name));
    const columns: Record<string, string[]> = {};
    for (const table of tables) {
      const definitions = await client.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `PRAGMA table_info(${sqlIdentifier(table)})`,
      );
      columns[table] = definitions.map((definition) => [
        String(definition.name),
        String(definition.type),
        Number(definition.notnull),
        definition.dflt_value === null || definition.dflt_value === undefined ? '' : String(definition.dflt_value),
        Number(definition.pk),
      ].join('|'));
    }
    return { tables, columns };
  }

  /**
   * SQLite comprueba las FKs en el momento de cada INSERT, así que hay que
   * insertar primero las tablas padre y borrar primero las tablas hijas.
   * Las sesiones no se copian: la importación siempre cierra la sesión actual.
   */
  async tableOrder(client: PrismaClient): Promise<{ insertOrder: string[]; deleteOrder: string[] }> {
    const { tables } = await this.readSchema(client);
    const tableSet = new Set(tables);
    const dependencies = new Map<string, string[]>();
    for (const table of tables) {
      const rows = await client.$queryRawUnsafe<Array<{ table: string }>>(
        `PRAGMA foreign_key_list(${sqlIdentifier(table)})`,
      );
      dependencies.set(
        table,
        [...new Set(rows.map((row) => String(row.table)).filter((parent) => parent && parent !== table && tableSet.has(parent)))],
      );
    }

    const order: string[] = [];
    const state = new Map<string, 'visiting' | 'done'>();
    const visit = (table: string): void => {
      const current = state.get(table);
      if (current === 'done') return;
      if (current === 'visiting') {
        throw new Error(`Ciclo de referencias entre tablas al importar el respaldo: ${table}`);
      }
      state.set(table, 'visiting');
      for (const parent of dependencies.get(table) ?? []) visit(parent);
      state.set(table, 'done');
      order.push(table);
    };
    for (const table of tables) visit(table);

    return {
      insertOrder: order.filter(
        (table) =>
          table !== 'Session' && table !== 'MfaChallenge' && table !== 'SsoLoginState',
      ),
      deleteOrder: [...order].reverse(),
    };
  }

  schemasEqual(left: SchemaSnapshot, right: SchemaSnapshot): boolean {
    if (left.tables.length !== right.tables.length) return false;
    for (let index = 0; index < left.tables.length; index += 1) {
      const table = left.tables[index];
      if (table !== right.tables[index]) return false;
      const leftColumns = left.columns[table] ?? [];
      const rightColumns = right.columns[table] ?? [];
      if (leftColumns.length !== rightColumns.length) return false;
      for (let column = 0; column < leftColumns.length; column += 1) {
        if (leftColumns[column] !== rightColumns[column]) return false;
      }
    }
    return true;
  }

  private sameList(left: string[], right: string[]): boolean {
    return left.length === right.length && left.every((value, index) => value === right[index]);
  }

  expectedMigrationNames(): string[] | null {
    try {
      const entries = readdirSync(join(process.cwd(), 'prisma', 'migrations'), { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
    } catch {
      return null;
    }
  }

}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value.toFixed(index === 0 || value >= 10 ? 0 : 1)} ${units[index]}`;
}
