import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { UserRole } from '../../prisma/client';

const toBoolean = ({ value }: { value: unknown }) =>
  value === true || value === 'true' || value === 'on' || value === '1';

export class SsoConfigDto {
  @Transform(toBoolean)
  @IsBoolean()
  enabled!: boolean;

  @IsString()
  @MaxLength(40)
  providerName!: string;

  @IsString()
  @MaxLength(2048)
  issuer!: string;

  @IsString()
  @MaxLength(512)
  clientId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  clientSecret?: string;

  @IsIn(['client_secret_basic', 'client_secret_post', 'none'])
  tokenEndpointAuthMethod!: string;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  clearClientSecret?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  redirectUri?: string;

  @IsString()
  @MaxLength(512)
  scopes!: string;

  @Transform(toBoolean)
  @IsBoolean()
  allowLocalLogin!: boolean;

  @Transform(toBoolean)
  @IsBoolean()
  autoProvision!: boolean;

  @IsEnum(UserRole)
  defaultRole!: UserRole;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  adminGroupClaim?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  adminGroupValue?: string;

  @Transform(toBoolean)
  @IsBoolean()
  syncAdminRole!: boolean;
}
