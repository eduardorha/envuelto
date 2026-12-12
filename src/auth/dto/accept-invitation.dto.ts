import { IsString, Length } from 'class-validator';

export class AcceptInvitationDto {
  @IsString()
  @Length(16, 256)
  token!: string;

  @IsString()
  @Length(8, 128)
  password!: string;

  @IsString()
  @Length(8, 128)
  confirmPassword!: string;
}
