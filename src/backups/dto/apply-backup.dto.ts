import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class ApplyBackupDto {
  @IsString()
  @Matches(/^[a-f0-9]{32}$/, { message: 'El identificador del respaldo no es válido.' })
  importId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  confirmation!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  currentPassword!: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  passphrase?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  mfaCode?: string;
}
