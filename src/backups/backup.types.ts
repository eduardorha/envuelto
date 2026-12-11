export interface BackupCount {
  key: string;
  label: string;
  value: number;
}

export interface BackupInspection {
  fileName: string;
  sizeBytes: number;
  sizeLabel: string;
  modifiedAt: string;
  encrypted: boolean;
  migrationName: string;
  expectedMigrationName: string;
  schemaMatches: boolean;
  keyVerified: boolean;
  encryptedSampleCount: number;
  adminEmails: string[];
  counts: BackupCount[];
  errors: string[];
  warnings: string[];
}

export interface StagedBackupMeta {
  id: string;
  fileName: string;
  size: number;
  createdAt: string;
  createdByUserId: string;
  encrypted?: boolean;
  inspection?: BackupInspection;
}

export interface StagedBackup {
  meta: StagedBackupMeta;
  filePath: string;
}

export interface ExportSnapshot {
  path: string;
  fileName: string;
  sizeBytes: number;
  encrypted: boolean;
}
