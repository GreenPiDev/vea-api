import { IsString, Length } from 'class-validator';
import { NormalizedEmail } from '../../common/validation/contact-fields';
import { SignInContextDto } from './sign-in-context.dto';

export class LoginDto extends SignInContextDto {
  @NormalizedEmail()
  email: string;

  // Not the new-password rules: whatever was typed is just compared.
  @IsString()
  @Length(1, 200)
  password: string;
}
