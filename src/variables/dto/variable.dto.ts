import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

function toBoolean(value: unknown): boolean {
  return value === true || value === 'true' || value === 'on' || value === '1';
}

export class CreateVariableDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @Matches(/^[A-Za-z_][A-Za-z0-9_]*$/)
  key!: string;

  @IsString()
  @MaxLength(10000)
  value!: string;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  confirmed?: boolean;
}

export class UpdateVariableDto {
  @IsString()
  @MaxLength(10000)
  value!: string;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  confirmed?: boolean;
}

export class CopyVariableDto {
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(64)
  sourceEnvironment!: string;

  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(64)
  targetEnvironment!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @Matches(/^[A-Za-z_][A-Za-z0-9_]*$/)
  key!: string;
}
