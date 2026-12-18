import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface JwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  organizationId: string | null;
  /** Session row — missing on tokens from before sessions existed (refused). */
  sid?: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('JWT_SECRET')!,
    });
  }

  // The session (`sid`) is checked in the same query, so signing out — here or
  // from another device — ends the token at once.
  //
  // The token only proves *who* the caller is. Role and organization are
  // re-read from the DB on every authenticated request instead of trusted
  // from the token's claims: a token lives 7 days, and trusting its claims
  // meant an admin removed from an organization (or a demoted/deleted user)
  // kept their old access until it expired. Cost: one primary-key lookup per
  // authenticated request — negligible next to the work the request does.
  // Everything downstream (RolesGuard, @CurrentUser(), org scoping) reads
  // request.user, so this is the single place the fix needs to live.
  async validate(payload: JwtPayload): Promise<JwtPayload> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        organizationId: true,
        deactivatedAt: true,
        sessions: {
          where: {
            id: payload.sid ?? '',
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          select: { id: true },
        },
      },
    });
    if (!user || user.deactivatedAt || user.sessions.length === 0) {
      // Deleted (e.g. after a data reset) or deactivated user, or an ended
      // session, holding a still-valid token.
      throw new UnauthorizedException();
    }
    return {
      sub: user.id,
      email: user.email,
      role: user.role,
      organizationId: user.organizationId,
      sid: payload.sid,
    };
  }
}
