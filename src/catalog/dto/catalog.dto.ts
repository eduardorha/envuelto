import { Transform } from 'class-transformer';
import { CatalogRequiredMode, CatalogRuleType } from '../../prisma/client';
import { IsArray, IsBoolean, IsEnum, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const ENVIRONMENT_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function toStringArray(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [];
  return (Array.isArray(value) ? value : [value]).map(String);
}

export class CreateDefinitionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @Matches(/^[A-Za-z_][A-Za-z0-9_]*$/)
  key!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsString()
  @Matches(ENVIRONMENT_NAME_PATTERN)
  @MaxLength(64)
  targetEnvironment!: string;

  @IsString()
  @MaxLength(10000)
  value!: string;

  @IsOptional()
  @Transform(({ value }) => value || CatalogRequiredMode.NONE)
  @IsEnum(CatalogRequiredMode)
  requiredMode?: CatalogRequiredMode;

  @IsOptional()
  @Transform(({ value }) => toStringArray(value))
  @IsArray()
  @IsString({ each: true })
  requiredProjectIds?: string[];

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isSensitive?: boolean;
}

export class SetCanonicalValueDto {
  @IsString()
  definitionId!: string;

  @IsString()
  @MaxLength(10000)
  value!: string;
}

export class UpdateCatalogValueDto {
  @IsString()
  @MaxLength(10000)
  value!: string;
}

export class UpdateDefinitionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @Matches(/^[A-Za-z_][A-Za-z0-9_]*$/)
  key!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @Transform(({ value }) => value || CatalogRequiredMode.NONE)
  @IsEnum(CatalogRequiredMode)
  requiredMode!: CatalogRequiredMode;

  @IsOptional()
  @Transform(({ value }) => toStringArray(value))
  @IsArray()
  @IsString({ each: true })
  requiredProjectIds?: string[];

  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isSensitive!: boolean;
}

export class CreateCatalogRuleDto {
  @IsString()
  @IsEnum(CatalogRuleType)
  type!: CatalogRuleType;

  @IsOptional()
  @Transform(({ value }) => value || undefined)
  @IsString()
  @MaxLength(64)
  projectId?: string;

  @IsOptional()
  @Transform(({ value }) => value || undefined)
  @IsString()
  @Matches(ENVIRONMENT_NAME_PATTERN)
  @MaxLength(64)
  environmentName?: string;

  @IsOptional()
  @Transform(({ value }) => (value === undefined || value === null || value === '' ? undefined : toStringArray(value)))
  @IsArray()
  @IsString({ each: true })
  @Matches(ENVIRONMENT_NAME_PATTERN, { each: true })
  @MaxLength(64, { each: true })
  environments?: string[];
}

export class UpdateCatalogRuleDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @Transform(({ value }) => (value === undefined || value === null || value === '' ? undefined : toStringArray(value)))
  @IsArray()
  @IsString({ each: true })
  @Matches(ENVIRONMENT_NAME_PATTERN, { each: true })
  @MaxLength(64, { each: true })
  environments?: string[];
}
