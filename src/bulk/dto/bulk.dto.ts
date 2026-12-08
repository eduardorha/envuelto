import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

function toStringArray(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [];
  return (Array.isArray(value) ? value : [value]).map(String);
}

export const BULK_OPERATIONS = ['TAG_ADD', 'TAG_REMOVE', 'UPDATE', 'DELETE', 'COPY'] as const;
export type BulkOperation = (typeof BULK_OPERATIONS)[number];

export class BulkOperationDto {
  @IsIn(BULK_OPERATIONS)
  operation!: BulkOperation;

  @Transform(({ value }) => toStringArray(value))
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  variableIds!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(64)
  tagId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  content?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  confirmation?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(64)
  targetEnvironment?: string;
}
