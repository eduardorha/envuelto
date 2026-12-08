import { IntegrationType } from '@prisma/client';

export { IntegrationType };

export interface S3IntegrationConfig {
  region: string;
  bucket: string;
  prefix?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  endpoint?: string;
  forcePathStyle?: boolean;
  serverSideEncryption?: 'AES256' | 'aws:kms' | false;
}

export interface GoogleDriveIntegrationConfig {
  mode: 'service_account' | 'oauth';
  folderId: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  refreshToken?: string;
  serviceAccountJson?: string | Record<string, unknown>;
}

export interface SmtpIntegrationConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
}

export type IntegrationConfig = S3IntegrationConfig | GoogleDriveIntegrationConfig | SmtpIntegrationConfig;
