import { IsOptional, IsString, Length } from 'class-validator';
import { NewPassword } from '../password';
import { VerifyCodeDto } from './verify-code.dto';

export class ResetPasswordDto extends VerifyCodeDto {
  @NewPassword()
  password: string;
}

export class ChangePasswordDto {
  /** Left out only by an account that has no password yet. */
  @IsOptional()
  @IsString()
  @Length(1, 200)
  currentPassword?: string;

  @NewPassword()
  newPassword: string;
}
