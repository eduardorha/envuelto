import { IsEmail, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { IntegrationType } from '../../prisma/client';

export class SaveIntegrationDto {
  @IsEnum(IntegrationType)
  type!: IntegrationType;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(10000)
  configJson!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class DeliveryEmailDto {
  @IsEmail()
  recipient!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}
