import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { UserRole } from '../prisma/client';

@Injectable()
export class EditorGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    // Allow access if user is Admin OR Editor
    // Since Option B: only Admin and Editor roles exist
    if (!user) return false;

    return user.role === UserRole.ADMIN || user.role === UserRole.EDITOR;
  }
}