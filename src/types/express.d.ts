import { UserRole } from '../prisma/client';

declare global {
  namespace Express {
    interface User {
      id: string;
      email: string;
      role: UserRole;
      isActive: boolean;
      mfaEnabled?: boolean;
      authMethod?: 'local' | 'sso';
    }

    interface Request {
      id?: string;
      user?: User;
      sessionId?: string;
    }
  }
}

export {};
