import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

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
  @MaxLength(128)
  currentPassword!: string;
}
