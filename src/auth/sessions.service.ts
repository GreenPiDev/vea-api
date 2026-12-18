import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';

const DAY_SECONDS = 24 * 60 * 60;
/** "Beni hatırla" ticked / unticked / not asked (the mobile app). */
export const SESSION_SECONDS = {
  remembered: 30 * DAY_SECONDS,
  short: DAY_SECONDS,
  unspecified: 7 * DAY_SECONDS,
};
// Ended sessions stay this long, so a device that returns is still "known".
const HISTORY_MS = 180 * DAY_SECONDS * 1000;

export interface SignInContext {
  remember?: boolean;
  deviceId?: string;
  userAgent?: string;
}

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly notifications: NotificationsGateway,
  ) {}

  async start(
    user: Pick<User, 'id' | 'email' | 'role' | 'organizationId'>,
    context: SignInContext,
  ): Promise<{ accessToken: string; newDevice: boolean }> {
    const userAgent = context.userAgent?.slice(0, 300) ?? null;
    const deviceId = context.deviceId ?? null;
    const [earlier, sameDevice] = await Promise.all([
      this.prisma.session.count({ where: { userId: user.id } }),
      this.prisma.session.count({
        where: {
          userId: user.id,
          ...(deviceId ? { deviceId } : { userAgent }),
        },
      }),
    ]);
    const seconds =
      context.remember === undefined
        ? SESSION_SECONDS.unspecified
        : context.remember
          ? SESSION_SECONDS.remembered
          : SESSION_SECONDS.short;
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        deviceId,
        userAgent,
        expiresAt: new Date(Date.now() + seconds * 1000),
      },
    });
    await this.prisma.session.deleteMany({
      where: {
        userId: user.id,
        expiresAt: { lt: new Date(Date.now() - HISTORY_MS) },
      },
    });
    const accessToken = await this.jwt.signAsync(
      {
        sub: user.id,
        sid: session.id,
        email: user.email,
        role: user.role,
        organizationId: user.organizationId,
      },
      { expiresIn: seconds },
    );
    // The very first sign-in isn't news to its owner.
    return { accessToken, newDevice: earlier > 0 && sameDevice === 0 };
  }

  async end(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    this.notifications.disconnectSessions([sessionId]);
  }

  /** Every session of the user, or all but `exceptId`. Returns how many ended. */
  async endAll(userId: string, exceptId?: string): Promise<number> {
    const open = await this.prisma.session.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        ...(exceptId && { id: { not: exceptId } }),
      },
      select: { id: true },
    });
    const ids = open.map((s) => s.id);
    if (ids.length === 0) return 0;
    await this.prisma.session.updateMany({
      where: { id: { in: ids } },
      data: { revokedAt: new Date() },
    });
    this.notifications.disconnectSessions(ids);
    return ids.length;
  }
}
