import { UserRole } from '@prisma/client';

declare global {
  namespace Express {
    interface User {
      id: string;
      email: string;
      role: UserRole;
      isActive: boolean;
    }

    interface Request {
      user?: User;
      sessionId?: string;
    }
  }
}

export {};
