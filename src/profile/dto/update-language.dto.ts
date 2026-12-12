import { IsIn, IsString } from 'class-validator';

export class UpdateLanguageDto {
  @IsString()
  @IsIn(['en', 'es'])
  language!: 'en' | 'es';
}
