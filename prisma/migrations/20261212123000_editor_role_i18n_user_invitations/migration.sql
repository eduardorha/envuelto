-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SsoConfig" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "providerName" TEXT NOT NULL DEFAULT 'SSO',
    "issuer" TEXT NOT NULL DEFAULT '',
    "clientId" TEXT NOT NULL DEFAULT '',
    "clientSecretEncrypted" TEXT,
    "tokenEndpointAuthMethod" TEXT NOT NULL DEFAULT 'client_secret_basic',
    "redirectUri" TEXT,
    "scopes" TEXT NOT NULL DEFAULT 'openid profile email',
    "allowLocalLogin" BOOLEAN NOT NULL DEFAULT true,
    "autoProvision" BOOLEAN NOT NULL DEFAULT false,
    "defaultRole" TEXT NOT NULL DEFAULT 'EDITOR',
    "adminGroupClaim" TEXT,
    "adminGroupValue" TEXT,
    "syncAdminRole" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_SsoConfig" ("adminGroupClaim", "adminGroupValue", "allowLocalLogin", "autoProvision", "clientId", "clientSecretEncrypted", "createdAt", "defaultRole", "enabled", "id", "issuer", "providerName", "redirectUri", "scopes", "syncAdminRole", "tokenEndpointAuthMethod", "updatedAt")
SELECT "adminGroupClaim", "adminGroupValue", "allowLocalLogin", "autoProvision", "clientId", "clientSecretEncrypted", "createdAt",
  CASE WHEN "defaultRole" = 'USER' THEN 'EDITOR' ELSE "defaultRole" END,
  "enabled", "id", "issuer", "providerName", "redirectUri", "scopes", "syncAdminRole", "tokenEndpointAuthMethod", "updatedAt"
FROM "SsoConfig";
DROP TABLE "SsoConfig";
ALTER TABLE "new_SsoConfig" RENAME TO "SsoConfig";

CREATE TABLE "new_User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'EDITOR',
    "languagePreference" TEXT NOT NULL DEFAULT 'en',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "invitationTokenHash" TEXT,
    "invitationExpiresAt" DATETIME,
    "invitationSentAt" DATETIME,
    "createdById" TEXT,
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "mfaSecretEncrypted" TEXT,
    "mfaPendingSecretEncrypted" TEXT,
    "mfaPendingCreatedAt" DATETIME,
    "mfaEnabledAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_User" ("createdAt", "email", "id", "isActive", "mfaEnabled", "mfaEnabledAt", "mfaPendingCreatedAt", "mfaPendingSecretEncrypted", "mfaSecretEncrypted", "passwordHash", "role", "updatedAt")
SELECT "createdAt", "email", "id", "isActive", "mfaEnabled", "mfaEnabledAt", "mfaPendingCreatedAt", "mfaPendingSecretEncrypted", "mfaSecretEncrypted", "passwordHash",
  CASE WHEN "role" = 'USER' THEN 'EDITOR' ELSE "role" END,
  "updatedAt"
FROM "User";
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "User_invitationTokenHash_key" ON "User"("invitationTokenHash");
CREATE INDEX "User_role_isActive_idx" ON "User"("role", "isActive");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
