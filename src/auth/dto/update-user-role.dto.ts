import { IsIn } from 'class-validator';
import { UserRole } from '../../prisma/client';

export class UpdateUserRoleDto {
  @IsIn([UserRole.ADMIN, UserRole.EDITOR])
  role!: UserRole;
}
