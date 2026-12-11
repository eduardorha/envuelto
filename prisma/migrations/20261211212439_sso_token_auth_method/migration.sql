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
    "defaultRole" TEXT NOT NULL DEFAULT 'USER',
    "adminGroupClaim" TEXT,
    "adminGroupValue" TEXT,
    "syncAdminRole" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_SsoConfig" ("adminGroupClaim", "adminGroupValue", "allowLocalLogin", "autoProvision", "clientId", "clientSecretEncrypted", "createdAt", "defaultRole", "enabled", "id", "issuer", "providerName", "redirectUri", "scopes", "syncAdminRole", "updatedAt") SELECT "adminGroupClaim", "adminGroupValue", "allowLocalLogin", "autoProvision", "clientId", "clientSecretEncrypted", "createdAt", "defaultRole", "enabled", "id", "issuer", "providerName", "redirectUri", "scopes", "syncAdminRole", "updatedAt" FROM "SsoConfig";
DROP TABLE "SsoConfig";
ALTER TABLE "new_SsoConfig" RENAME TO "SsoConfig";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
