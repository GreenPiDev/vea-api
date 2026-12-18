import { Matches } from 'class-validator';
import { NormalizedEmail } from '../../common/validation/contact-fields';
import { SignInContextDto } from './sign-in-context.dto';

export class VerifyCodeDto extends SignInContextDto {
  @NormalizedEmail()
  email: string;

  @Matches(/^\d{6}$/, { message: 'code must be a 6-digit number' })
  code: string;
}
