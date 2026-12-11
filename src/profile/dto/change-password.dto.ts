import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ChangePasswordDto {
  @IsString()
  @MaxLength(256)
  currentPassword!: string;

  @IsString()
  @MaxLength(128)
  newPassword!: string;

  @IsString()
  @MaxLength(128)
  confirmPassword!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  mfaCode?: string;
}
