import { IntegrationType } from '../prisma/client';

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

export interface WebhookIntegrationConfig {
  url: string;
  secret?: string;
  events?: string[];
  timeoutMs?: number;
}

export interface SlackIntegrationConfig {
  webhookUrl: string;
  events?: string[];
  channel?: string;
}

export interface TeamsIntegrationConfig {
  webhookUrl: string;
  events?: string[];
}

export type IntegrationConfig =
  | S3IntegrationConfig
  | GoogleDriveIntegrationConfig
  | SmtpIntegrationConfig
  | WebhookIntegrationConfig
  | SlackIntegrationConfig
  | TeamsIntegrationConfig;

export const NOTIFICATION_INTEGRATION_TYPES: readonly IntegrationType[] = [
  IntegrationType.WEBHOOK,
  IntegrationType.SLACK,
  IntegrationType.TEAMS,
];

export const DEFAULT_NOTIFICATION_EVENTS = [
  'change_request.created',
  'change_request.approved',
  'change_request.rejected',
  'change_request.applied',
] as const;

export function isNotificationType(type: IntegrationType): boolean {
  return NOTIFICATION_INTEGRATION_TYPES.includes(type);
}
