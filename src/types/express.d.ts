import { UserRole } from '../prisma/client';

declare global {
  namespace Express {
    interface User {
      id: string;
      email: string;
      role: UserRole;
      isActive: boolean;
      languagePreference?: string;
      mfaEnabled?: boolean;
      authMethod?: 'local' | 'sso';
    }

    interface Request {
      id?: string;
      user?: User;
      sessionId?: string;
      lang?: 'en' | 'es';
    }
  }
}

export {};
