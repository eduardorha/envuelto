import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ENVIRONMENT_NAME_PATTERN } from '../environment-defaults';

function toOptionalInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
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
}
