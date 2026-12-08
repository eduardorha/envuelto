import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

function toBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return value === true || value === 'true' || value === 'on' || value === '1';
}

function toInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export const VARIABLE_SORT_FIELDS = ['key', 'updatedAt', 'createdAt'] as const;
export const VARIABLE_SORT_ORDERS = ['asc', 'desc'] as const;

export class VariableQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  tagId?: string;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  hasValue?: boolean;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  hasCatalogValue?: boolean;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  sensitive?: boolean;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  warnings?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  updatedFrom?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  updatedTo?: string;

  @IsOptional()
  @IsIn(VARIABLE_SORT_FIELDS)
  sort?: (typeof VARIABLE_SORT_FIELDS)[number];

  @IsOptional()
  @IsIn(VARIABLE_SORT_ORDERS)
  order?: (typeof VARIABLE_SORT_ORDERS)[number];

  @IsOptional()
  @Transform(({ value }) => toInt(value))
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(({ value }) => toInt(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
