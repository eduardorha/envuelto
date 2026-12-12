import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ProjectRole, UserRole } from '../../prisma/client';

function trimOrUndefined(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function toBoolean(value: unknown): boolean {
  return value === true || value === 'true' || value === 'on' || value === '1';
}

export class CreateUserDto {
  @IsEmail()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  email!: string;

  @Transform(({ value }) => trimOrUndefined(value))
  @ValidateIf((object: CreateUserDto) => object.password !== undefined)
  @IsString()
  @Length(8, 128)
  password?: string;

  @IsOptional()
  @Transform(({ value }) => trimOrUndefined(value))
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @IsOptional()
  @Transform(({ value }) => trimOrUndefined(value))
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @IsOptional()
  @Transform(({ value }) => trimOrUndefined(value) ?? UserRole.EDITOR)
  @IsIn([UserRole.ADMIN, UserRole.EDITOR])
  role: UserRole = UserRole.EDITOR;

  @IsOptional()
  @Transform(({ value }) => trimOrUndefined(value))
  @IsString()
  @MaxLength(64)
  projectId?: string;

  @IsOptional()
  @Transform(({ value }) => trimOrUndefined(value))
  @IsIn(Object.values(ProjectRole))
  projectRole?: ProjectRole;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  sendInvitation?: boolean;
}
