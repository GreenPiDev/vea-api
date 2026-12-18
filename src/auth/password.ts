import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import * as bcrypt from 'bcrypt';

const PASSWORD_ROUNDS = 12;

/** At least 8 characters with a letter and a digit. vea-frontend lib/authForms.ts mirrors this. */
export function NewPassword() {
  return applyDecorators(
    IsString(),
    MinLength(8),
    // bcrypt reads only the first 72 bytes; 64 characters is under it for
    // ordinary text and long enough for any passphrase.
    MaxLength(64),
    Matches(/(?=.*\p{L})(?=.*\d)/u, {
      message: 'password must contain a letter and a digit',
    }),
  );
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, PASSWORD_ROUNDS);
}

export function passwordMatches(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
