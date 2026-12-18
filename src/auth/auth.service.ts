import { Injectable } from '@nestjs/common';
import { ConsentType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccountView, UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { AuthError } from './auth-errors';
import { OtpService } from './otp.service';
import { SessionsService, SignInContext } from './sessions.service';
import { hashPassword, passwordMatches } from './password';
import type { RegisterDto } from './dto/register.dto';

export const MAX_PASSWORD_FAILURES = 10;
export const LOCK_MS = 15 * 60 * 1000;
export const REGISTRATION_TTL_MS = 60 * 60 * 1000;
/** Bump when the KVKK text or the user agreement changes: the consent row says which one was shown. */
export const CONSENT_VERSION = '2026-12-draft';

export interface SignedIn {
  accessToken: string;
  user: AccountView;
}

/**
 * Sign-up and sign-in. Every way in (password, e-mail code, registration,
 * password reset) ends in signIn(), which opens a revocable session.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly mail: MailService,
    private readonly otp: OtpService,
    private readonly sessions: SessionsService,
  ) {}

  /**
   * Step 1 of sign-up: keeps the form and mails a code. No user exists until
   * verifyRegistration. The returned id ties the code to *this* form: someone
   * else registering the same address can't get their password onto the
   * account the real owner confirms.
   */
  async register(
    dto: RegisterDto,
  ): Promise<{ registrationId: string; code: string }> {
    await this.assertCanRegister(dto.email);
    const passwordHash = await hashPassword(dto.password);
    const pending = await this.prisma.pendingRegistration.create({
      data: {
        email: dto.email,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        passwordHash,
      },
    });
    await this.prisma.pendingRegistration.deleteMany({
      where: { createdAt: { lt: new Date(Date.now() - REGISTRATION_TTL_MS) } },
    });
    const code = await this.otp.send(dto.email, 'REGISTER', (c) =>
      this.mail.sendVerificationCode(dto.email, c, 'REGISTER'),
    );
    return { registrationId: pending.id, code };
  }

  async verifyRegistration(
    registrationId: string,
    code: string,
    context: SignInContext,
  ): Promise<SignedIn> {
    const pending = await this.prisma.pendingRegistration.findUnique({
      where: { id: registrationId },
    });
    if (
      !pending ||
      pending.createdAt.getTime() < Date.now() - REGISTRATION_TTL_MS
    ) {
      throw new AuthError('REGISTRATION_EXPIRED');
    }
    await this.otp.verify(pending.email, 'REGISTER', code);
    await this.assertCanRegister(pending.email);

    const profile = {
      firstName: pending.firstName,
      lastName: pending.lastName,
      name: `${pending.firstName} ${pending.lastName}`,
      phone: pending.phone,
      emailVerifiedAt: new Date(),
    };
    const userId = await this.prisma.$transaction(async (tx) => {
      // An invited seller/admin already has a row (with their role) —
      // registering completes it.
      const user = await tx.user.upsert({
        where: { email: pending.email },
        update: profile,
        create: { email: pending.email, ...profile },
      });
      await tx.passwordCredential.create({
        data: { userId: user.id, passwordHash: pending.passwordHash },
      });
      await tx.userConsent.createMany({
        data: [
          ConsentType.KVKK_NOTICE,
          ConsentType.USER_AGREEMENT,
          ConsentType.ACCURACY_DECLARATION,
        ].map((type) => ({ userId: user.id, type, version: CONSENT_VERSION })),
      });
      await tx.pendingRegistration.deleteMany({
        where: { email: pending.email },
      });
      return user.id;
    });
    return this.signIn(userId, context);
  }

  async login(
    email: string,
    password: string,
    context: SignInContext,
  ): Promise<SignedIn> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { credential: true },
    });
    if (!user) throw new AuthError('INVALID_CREDENTIALS');
    if (!user.credential) throw new AuthError('NO_PASSWORD');
    await this.checkPassword(
      user.credential,
      password,
      new AuthError('INVALID_CREDENTIALS'),
    );
    if (user.deactivatedAt) throw new AuthError('ACCOUNT_DEACTIVATED');
    return this.signIn(user.id, context);
  }

  /** Sign in without the password. */
  async requestCode(email: string): Promise<string> {
    await this.activeUser(email);
    return this.otp.send(email, 'LOGIN', (code) =>
      this.mail.sendVerificationCode(email, code, 'LOGIN'),
    );
  }

  async verifyCode(
    email: string,
    code: string,
    context: SignInContext,
  ): Promise<SignedIn> {
    await this.otp.verify(email, 'LOGIN', code);
    const user = await this.activeUser(email);
    return this.signIn(user.id, context);
  }

  async forgotPassword(email: string): Promise<string> {
    await this.activeUser(email);
    return this.otp.send(email, 'PASSWORD_RESET', (code) =>
      this.mail.sendVerificationCode(email, code, 'PASSWORD_RESET'),
    );
  }

  async resetPassword(
    email: string,
    code: string,
    password: string,
    context: SignInContext,
  ): Promise<SignedIn> {
    await this.otp.verify(email, 'PASSWORD_RESET', code);
    const user = await this.activeUser(email);
    await this.setPassword(user.id, password);
    await this.sessions.endAll(user.id);
    this.mail.sendPasswordChanged(email);
    return this.signIn(user.id, context);
  }

  /** From the account page. Ends every other session. */
  async changePassword(
    userId: string,
    sessionId: string | undefined,
    currentPassword: string | undefined,
    newPassword: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { credential: true },
    });
    // No password yet (invited, signed in with a code): nothing to confirm.
    if (user.credential) {
      await this.checkPassword(
        user.credential,
        currentPassword ?? '',
        new AuthError('WRONG_PASSWORD'),
      );
    }
    await this.setPassword(userId, newPassword);
    await this.sessions.endAll(userId, sessionId);
    this.mail.sendPasswordChanged(user.email);
  }

  private async signIn(
    userId: string,
    context: SignInContext,
  ): Promise<SignedIn> {
    const user = await this.users.findAccount(userId);
    if (!user) throw new AuthError('NO_ACCOUNT');
    const { accessToken, newDevice } = await this.sessions.start(user, context);
    if (newDevice) {
      this.mail.sendNewDeviceSignIn(user.email, context.userAgent);
    }
    return { accessToken, user };
  }

  private async activeUser(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new AuthError('NO_ACCOUNT');
    if (user.deactivatedAt) throw new AuthError('ACCOUNT_DEACTIVATED');
    return user;
  }

  private async assertCanRegister(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { credential: true },
    });
    if (user?.deactivatedAt) throw new AuthError('ACCOUNT_DEACTIVATED');
    if (user?.credential) throw new AuthError('EMAIL_TAKEN');
  }

  private async setPassword(userId: string, password: string): Promise<void> {
    const fields = {
      passwordHash: await hashPassword(password),
      temporary: false,
      failedAttempts: 0,
      lockedUntil: null,
    };
    await this.prisma.passwordCredential.upsert({
      where: { userId },
      update: fields,
      create: { userId, ...fields },
    });
  }

  /**
   * The failure is counted before comparing, so parallel guesses all count;
   * a match resets it. The lock only stops passwords — the owner can still
   * come in with an e-mail code.
   */
  private async checkPassword(
    credential: {
      userId: string;
      passwordHash: string;
      lockedUntil: Date | null;
    },
    password: string,
    mismatch: AuthError,
  ): Promise<void> {
    const { userId, passwordHash, lockedUntil } = credential;
    if (lockedUntil && lockedUntil > new Date()) {
      throw new AuthError(
        'ACCOUNT_LOCKED',
        Math.ceil((lockedUntil.getTime() - Date.now()) / 1000),
      );
    }
    const { failedAttempts } = await this.prisma.passwordCredential.update({
      where: { userId },
      data: { failedAttempts: { increment: 1 } },
    });
    if (failedAttempts > MAX_PASSWORD_FAILURES) {
      await this.prisma.passwordCredential.update({
        where: { userId },
        data: {
          failedAttempts: 0,
          lockedUntil: new Date(Date.now() + LOCK_MS),
        },
      });
      throw new AuthError('ACCOUNT_LOCKED', LOCK_MS / 1000);
    }
    if (!(await passwordMatches(password, passwordHash))) throw mismatch;
    await this.prisma.passwordCredential.update({
      where: { userId },
      data: { failedAttempts: 0, lockedUntil: null },
    });
  }
}
