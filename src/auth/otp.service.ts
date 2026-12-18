import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { VerificationPurpose } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AuthError } from './auth-errors';

export const CODE_TTL_MINUTES = 10;
export const MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SECONDS = 60;
export const MAX_CODES_PER_HOUR = 5;
const CODE_ROUNDS = 10;
const HOUR_MS = 60 * 60 * 1000;

/**
 * One-time codes. Limits are per target (e-mail), in the DB, so changing IP
 * doesn't help: at most MAX_CODES_PER_HOUR × MAX_ATTEMPTS guesses an hour
 * out of a million codes.
 */
@Injectable()
export class OtpService {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates a code and hands it to `deliver`; a failed delivery doesn't use up the cooldown. */
  async send(
    target: string,
    purpose: VerificationPurpose,
    deliver: (code: string) => Promise<void>,
  ): Promise<string> {
    const now = Date.now();
    const recent = await this.prisma.verificationCode.findMany({
      where: { target, createdAt: { gt: new Date(now - HOUR_MS) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (recent.length > 0) {
      const wait =
        RESEND_COOLDOWN_SECONDS * 1000 - (now - recent[0].createdAt.getTime());
      if (wait > 0) {
        throw new AuthError('CODE_COOLDOWN', Math.ceil(wait / 1000));
      }
    }
    if (recent.length >= MAX_CODES_PER_HOUR) {
      const oldest = recent[recent.length - 1].createdAt.getTime();
      throw new AuthError(
        'CODE_LIMIT',
        Math.ceil((oldest + HOUR_MS - now) / 1000),
      );
    }

    // Only the newest code works; day-old rows have no further use.
    await this.prisma.verificationCode.updateMany({
      where: { target, purpose, consumedAt: null },
      data: { consumedAt: new Date(now) },
    });
    await this.prisma.verificationCode.deleteMany({
      where: { target, createdAt: { lt: new Date(now - 24 * HOUR_MS) } },
    });

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const record = await this.prisma.verificationCode.create({
      data: {
        target,
        purpose,
        codeHash: await bcrypt.hash(code, CODE_ROUNDS),
        expiresAt: new Date(now + CODE_TTL_MINUTES * 60 * 1000),
      },
    });
    try {
      await deliver(code);
    } catch {
      await this.prisma.verificationCode.delete({ where: { id: record.id } });
      throw new AuthError('MAIL_FAILED');
    }
    return code;
  }

  /** Consumes the code, or throws INVALID_CODE. */
  async verify(
    target: string,
    purpose: VerificationPurpose,
    code: string,
  ): Promise<void> {
    const record = await this.prisma.verificationCode.findFirst({
      where: { target, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!record) throw new AuthError('INVALID_CODE');

    // The attempt is counted before the comparison, in one conditional
    // update: parallel guesses can't slip past the limit.
    const attempt = await this.prisma.verificationCode.updateMany({
      where: {
        id: record.id,
        consumedAt: null,
        attempts: { lt: MAX_ATTEMPTS },
        expiresAt: { gt: new Date() },
      },
      data: { attempts: { increment: 1 } },
    });
    if (attempt.count === 0) throw new AuthError('INVALID_CODE');
    if (!(await bcrypt.compare(code, record.codeHash))) {
      throw new AuthError('INVALID_CODE');
    }
    const consumed = await this.prisma.verificationCode.updateMany({
      where: { id: record.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count === 0) throw new AuthError('INVALID_CODE');
  }
}
