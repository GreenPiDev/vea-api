import { Equals, IsString, Length, Matches } from 'class-validator';
import {
  E164Phone,
  NormalizedEmail,
  TrimmedText,
} from '../../common/validation/contact-fields';
import { NewPassword } from '../password';
import { SignInContextDto } from './sign-in-context.dto';

export class RegisterDto {
  @TrimmedText(60)
  firstName: string;

  @TrimmedText(60)
  lastName: string;

  @NormalizedEmail()
  email: string;

  @E164Phone()
  phone: string;

  @NewPassword()
  password: string;

  /** KVKK aydınlatma metni okundu. */
  @Equals(true)
  kvkkAccepted: boolean;

  /** Kullanıcı sözleşmesi kabul edildi. */
  @Equals(true)
  agreementAccepted: boolean;

  /** "Bilgilerimin doğru olduğunu onaylıyorum." */
  @Equals(true)
  accuracyConfirmed: boolean;
}

export class VerifyRegistrationDto extends SignInContextDto {
  @IsString()
  @Length(1, 40)
  registrationId: string;

  @Matches(/^\d{6}$/, { message: 'code must be a 6-digit number' })
  code: string;
}
