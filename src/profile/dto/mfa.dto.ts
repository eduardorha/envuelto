import { IsString, MaxLength, MinLength } from 'class-validator';

export class EnableMfaDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  code!: string;
}

export class MfaPasswordCodeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  password!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  code!: string;
}
