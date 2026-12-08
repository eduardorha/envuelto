import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export class CreateTagDto {
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name!: string;

  @IsOptional()
  @IsString()
  @Matches(COLOR_PATTERN, { message: 'color must be a #RRGGBB hex value' })
  color?: string;
}

export class UpdateTagDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(COLOR_PATTERN, { message: 'color must be a #RRGGBB hex value' })
  color?: string;
}

export class AssignTagDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  tagId!: string;
}
