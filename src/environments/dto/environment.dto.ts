import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ENVIRONMENT_NAME_PATTERN, defaultEnvironmentProtected } from '../environment-defaults';

function toOptionalInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
}

function toOptionalBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'on', 'yes', 'si', 'sí'].includes(normalized)) return true;
  if (['false', '0', 'off', 'no'].includes(normalized)) return false;
  return undefined;
}

export class CreateEnvironmentDto {
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  @Matches(ENVIRONMENT_NAME_PATTERN, {
    message: 'El identificador solo admite minúsculas, números y guiones',
  })
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  label?: string;

  @IsOptional()
  @Transform(({ value }) => toOptionalInt(value))
  @IsInt()
  @Min(0)
  @Max(999)
  position?: number;

  @IsOptional()
  @Transform(({ value }) => toOptionalBoolean(value))
  @IsBoolean()
  isProtected?: boolean;
}

export class UpdateEnvironmentDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  label?: string;

  @IsOptional()
  @Transform(({ value }) => toOptionalInt(value))
  @IsInt()
  @Min(0)
  @Max(999)
  position?: number;

  @IsOptional()
  @Transform(({ value }) => toOptionalBoolean(value))
  @IsBoolean()
  isProtected?: boolean;
}

export function resolveNewEnvironmentProtection(
  name: string,
  label: string | undefined,
  explicit?: boolean,
): boolean {
  return explicit ?? defaultEnvironmentProtected(name, label);
}
