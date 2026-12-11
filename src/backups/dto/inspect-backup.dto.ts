import { IsOptional, IsString, MaxLength } from 'class-validator';

export class InspectBackupDto {
  @IsOptional()
  @IsString()
  @MaxLength(256)
  passphrase?: string;
}
