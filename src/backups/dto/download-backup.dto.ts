import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class DownloadBackupDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  currentPassword!: string;

  @IsString()
  @MinLength(12, { message: 'La contraseña del respaldo debe tener al menos 12 caracteres.' })
  @MaxLength(256)
  passphrase!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(256)
  passphraseConfirm!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  mfaCode?: string;
}
