import { HttpException, HttpStatus } from '@nestjs/common';

/** Machine-readable reasons the web app turns into its own (translated) text. */
export type AuthErrorCode =
  | 'ACCOUNT_DEACTIVATED'
  | 'ACCOUNT_LOCKED'
  | 'CODE_COOLDOWN'
  | 'CODE_LIMIT'
  | 'EMAIL_TAKEN'
  | 'INVALID_CODE'
  | 'INVALID_CREDENTIALS'
  | 'MAIL_FAILED'
  | 'NO_ACCOUNT'
  | 'NO_PASSWORD'
  | 'REGISTRATION_EXPIRED'
  | 'WRONG_PASSWORD';

const ERRORS: Record<AuthErrorCode, [HttpStatus, string]> = {
  ACCOUNT_DEACTIVATED: [HttpStatus.FORBIDDEN, 'Account deactivated'],
  ACCOUNT_LOCKED: [HttpStatus.TOO_MANY_REQUESTS, 'Too many wrong passwords'],
  CODE_COOLDOWN: [HttpStatus.TOO_MANY_REQUESTS, 'A code was just sent'],
  CODE_LIMIT: [HttpStatus.TOO_MANY_REQUESTS, 'Too many codes requested'],
  EMAIL_TAKEN: [HttpStatus.CONFLICT, 'This e-mail already has an account'],
  INVALID_CODE: [HttpStatus.UNAUTHORIZED, 'Invalid or expired code'],
  INVALID_CREDENTIALS: [HttpStatus.UNAUTHORIZED, 'Wrong e-mail or password'],
  MAIL_FAILED: [HttpStatus.SERVICE_UNAVAILABLE, 'The e-mail could not be sent'],
  NO_ACCOUNT: [HttpStatus.NOT_FOUND, 'No account with this e-mail'],
  NO_PASSWORD: [HttpStatus.CONFLICT, 'This account has no password yet'],
  REGISTRATION_EXPIRED: [HttpStatus.GONE, 'Registration expired, start again'],
  WRONG_PASSWORD: [HttpStatus.FORBIDDEN, 'The current password is wrong'],
};

export class AuthError extends HttpException {
  constructor(
    readonly code: AuthErrorCode,
    /** Seconds until it's worth trying again. */
    retryAfter?: number,
  ) {
    const [status, message] = ERRORS[code];
    super(
      { statusCode: status, message, code, ...(retryAfter && { retryAfter }) },
      status,
    );
  }
}
