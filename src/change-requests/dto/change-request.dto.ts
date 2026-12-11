import { ChangeRequestStatus } from '../../prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class RejectChangeRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ChangeRequestFilterDto {
  @IsOptional()
  @IsEnum(ChangeRequestStatus)
  status?: ChangeRequestStatus;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  environmentId?: string;
}
