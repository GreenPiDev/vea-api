import * as bcrypt from 'bcrypt';
import {
  AuthService,
  LOCK_MS,
  MAX_PASSWORD_FAILURES,
  REGISTRATION_TTL_MS,
} from './auth.service';
import { AuthError } from './auth-errors';
import { OtpService } from './otp.service';
import { SessionsService } from './sessions.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';

const EMAIL = 'ada@example.com';
const PASSWORD = 'Dogru1234';

describe('AuthService', () => {
  let hash: string;
  let prisma: {
    user: Record<string, jest.Mock>;
    passwordCredential: Record<string, jest.Mock>;
    pendingRegistration: Record<string, jest.Mock>;
    userConsent: Record<string, jest.Mock>;
    $transaction: jest.Mock;
  };
  let otp: { send: jest.Mock; verify: jest.Mock };
  let sessions: { start: jest.Mock; endAll: jest.Mock };
  let mail: Record<string, jest.Mock>;
  let service: AuthService;

  const account = (overrides: Record<string, unknown> = {}) => ({
    id: 'user-1',
    email: EMAIL,
    deactivatedAt: null,
    credential: { userId: 'user-1', passwordHash: hash, lockedUntil: null },
    ...overrides,
  });

  beforeAll(async () => {
    hash = await bcrypt.hash(PASSWORD, 4);
  });

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(account()),
        findUniqueOrThrow: jest.fn().mockResolvedValue(account()),
        upsert: jest.fn().mockResolvedValue({ id: 'user-1' }),
      },
      passwordCredential: {
        update: jest.fn().mockResolvedValue({ failedAttempts: 1 }),
        upsert: jest.fn(),
        create: jest.fn(),
      },
      pendingRegistration: {
        create: jest.fn().mockResolvedValue({ id: 'reg-1' }),
        findUnique: jest.fn(),
        deleteMany: jest.fn(),
      },
      userConsent: { createMany: jest.fn() },
      $transaction: jest.fn((work: (tx: unknown) => unknown) => work(prisma)),
    };
    otp = { send: jest.fn().mockResolvedValue('123456'), verify: jest.fn() };
    sessions = {
      start: jest
        .fn()
        .mockResolvedValue({ accessToken: 'jwt', newDevice: false }),
      endAll: jest.fn(),
    };
    mail = {
      sendVerificationCode: jest.fn(),
      sendPasswordChanged: jest.fn(),
      sendNewDeviceSignIn: jest.fn(),
    };
    service = new AuthService(
      prisma as unknown as PrismaService,
      {
        findAccount: jest
          .fn()
          .mockResolvedValue({ id: 'user-1', email: EMAIL }),
      } as unknown as UsersService,
      mail as unknown as MailService,
      otp as unknown as OtpService,
      sessions as unknown as SessionsService,
    );
  });

  describe('login', () => {
    it('signs in with the right password and clears the failure count', async () => {
      await expect(service.login(EMAIL, PASSWORD, {})).resolves.toMatchObject({
        accessToken: 'jwt',
      });
      expect(prisma.passwordCredential.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: { failedAttempts: 0, lockedUntil: null },
        }),
      );
    });

    it('answers a wrong password and an unknown e-mail alike', async () => {
      await expect(service.login(EMAIL, 'yanlis', {})).rejects.toMatchObject({
        code: 'INVALID_CREDENTIALS',
      });
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.login(EMAIL, PASSWORD, {})).rejects.toMatchObject({
        code: 'INVALID_CREDENTIALS',
      });
    });

    it('locks after too many failures — the right password is refused too', async () => {
      prisma.passwordCredential.update.mockResolvedValue({
        failedAttempts: MAX_PASSWORD_FAILURES + 1,
      });
      await expect(service.login(EMAIL, PASSWORD, {})).rejects.toMatchObject({
        code: 'ACCOUNT_LOCKED',
      });

      prisma.user.findUnique.mockResolvedValue(
        account({
          credential: {
            userId: 'user-1',
            passwordHash: hash,
            lockedUntil: new Date(Date.now() + LOCK_MS),
          },
        }),
      );
      await expect(service.login(EMAIL, PASSWORD, {})).rejects.toMatchObject({
        code: 'ACCOUNT_LOCKED',
      });
      expect(sessions.start).not.toHaveBeenCalled();
    });

    it('tells an invited account to use a code when it has no password', async () => {
      prisma.user.findUnique.mockResolvedValue(account({ credential: null }));
      await expect(service.login(EMAIL, PASSWORD, {})).rejects.toMatchObject({
        code: 'NO_PASSWORD',
      });
    });

    it('reveals a deactivated account only to its password', async () => {
      prisma.user.findUnique.mockResolvedValue(
        account({ deactivatedAt: new Date() }),
      );
      await expect(service.login(EMAIL, 'yanlis', {})).rejects.toMatchObject({
        code: 'INVALID_CREDENTIALS',
      });
      await expect(service.login(EMAIL, PASSWORD, {})).rejects.toMatchObject({
        code: 'ACCOUNT_DEACTIVATED',
      });
    });

    it('mails the owner about a new device', async () => {
      sessions.start.mockResolvedValue({ accessToken: 'jwt', newDevice: true });
      await service.login(EMAIL, PASSWORD, { userAgent: 'Firefox' });
      expect(mail.sendNewDeviceSignIn).toHaveBeenCalledWith(EMAIL, 'Firefox');
    });
  });

  describe('e-mail code', () => {
    it('no longer creates an account for an unknown e-mail', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.requestCode(EMAIL)).rejects.toMatchObject({
        code: 'NO_ACCOUNT',
      });
      expect(prisma.user.upsert).not.toHaveBeenCalled();
      expect(otp.send).not.toHaveBeenCalled();
    });

    it('sends nothing to a deactivated account', async () => {
      prisma.user.findUnique.mockResolvedValue(
        account({ deactivatedAt: new Date() }),
      );
      await expect(service.requestCode(EMAIL)).rejects.toMatchObject({
        code: 'ACCOUNT_DEACTIVATED',
      });
      expect(otp.send).not.toHaveBeenCalled();
    });
  });

  describe('registration', () => {
    const form = {
      firstName: 'Ada',
      lastName: 'Yılmaz',
      email: EMAIL,
      phone: '+905551112233',
      password: PASSWORD,
      kvkkAccepted: true,
      agreementAccepted: true,
      accuracyConfirmed: true,
    };
    const pending = (createdAt = new Date()) => ({
      id: 'reg-1',
      email: EMAIL,
      firstName: 'Ada',
      lastName: 'Yılmaz',
      phone: '+905551112233',
      passwordHash: 'hashed',
      createdAt,
    });

    it('creates no user before the code, and stores no plain password', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.register(form)).resolves.toMatchObject({
        registrationId: 'reg-1',
      });
      expect(prisma.user.upsert).not.toHaveBeenCalled();
      expect(
        JSON.stringify(prisma.pendingRegistration.create.mock.calls),
      ).not.toContain(PASSWORD);
    });

    it('refuses an e-mail that already has a password', async () => {
      await expect(service.register(form)).rejects.toMatchObject({
        code: 'EMAIL_TAKEN',
      });
    });

    it('completes an invited account without touching its role', async () => {
      prisma.user.findUnique.mockResolvedValue(account({ credential: null }));
      prisma.pendingRegistration.findUnique.mockResolvedValue(pending());
      await service.verifyRegistration('reg-1', '123456', {});

      const [[args]] = prisma.user.upsert.mock.calls as [
        [{ update: Record<string, unknown> }],
      ];
      expect(args.update).toMatchObject({ name: 'Ada Yılmaz' });
      expect(args.update).not.toHaveProperty('role');
      expect(prisma.userConsent.createMany).toHaveBeenCalled();
    });

    it('creates nothing on a wrong code', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.pendingRegistration.findUnique.mockResolvedValue(pending());
      otp.verify.mockRejectedValue(new AuthError('INVALID_CODE'));
      await expect(
        service.verifyRegistration('reg-1', '000000', {}),
      ).rejects.toMatchObject({ code: 'INVALID_CODE' });
      expect(prisma.user.upsert).not.toHaveBeenCalled();
    });

    it('expires', async () => {
      prisma.pendingRegistration.findUnique.mockResolvedValue(
        pending(new Date(Date.now() - REGISTRATION_TTL_MS - 1000)),
      );
      await expect(
        service.verifyRegistration('reg-1', '123456', {}),
      ).rejects.toMatchObject({ code: 'REGISTRATION_EXPIRED' });
    });
  });

  describe('passwords', () => {
    it('a reset ends every session, then signs in', async () => {
      await service.resetPassword(EMAIL, '123456', 'Yeni12345', {});
      expect(sessions.endAll).toHaveBeenCalledWith('user-1');
      expect(sessions.start).toHaveBeenCalled();
      expect(mail.sendPasswordChanged).toHaveBeenCalledWith(EMAIL);
    });

    it('a change needs the current password and keeps this session', async () => {
      await expect(
        service.changePassword('user-1', 's-1', 'yanlis', 'Yeni12345'),
      ).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
      expect(prisma.passwordCredential.upsert).not.toHaveBeenCalled();

      await service.changePassword('user-1', 's-1', PASSWORD, 'Yeni12345');
      expect(sessions.endAll).toHaveBeenCalledWith('user-1', 's-1');
    });

    it('an account without a password can set its first one', async () => {
      prisma.user.findUniqueOrThrow.mockResolvedValue(
        account({ credential: null }),
      );
      await service.changePassword('user-1', 's-1', undefined, 'Yeni12345');
      expect(prisma.passwordCredential.upsert).toHaveBeenCalled();
    });
  });
});
