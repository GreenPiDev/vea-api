import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { SOCKET_EVENTS } from '../realtime/socket-events';
import { getCorsOrigins } from '../config/cors-origins';
import { PrismaService } from '../prisma/prisma.service';

function sessionRoom(sessionId: string): string {
  return `session:${sessionId}`;
}

function userRoom(userId: string): string {
  return `user:${userId}`;
}

/**
 * Identifies the socket's user (if any) so NotificationsService can push to
 * them directly. Shares the same underlying Socket.IO server/connection as
 * ExhibitionGateway (no separate namespace) — a client only opens one
 * socket, this just adds an extra "which room(s) does this connection
 * belong to" step on top.
 *
 * Auth is optional, not required: anonymous exhibition browsing must keep
 * working on the same connection, so a missing/invalid token just means
 * this particular socket never joins a `user:<id>` room and simply never
 * receives notifications — it does not disconnect or error.
 */
@WebSocketGateway({ cors: { origin: getCorsOrigins() } })
export class NotificationsGateway implements OnGatewayConnection {
  private readonly logger = new Logger(NotificationsGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const token = client.handshake.auth?.token as string | undefined;
    if (!token) return;

    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: this.config.get<string>('JWT_SECRET'),
      });
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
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
      if (!user || user.deactivatedAt || user.sessions.length === 0) return;
      await client.join([
        userRoom(payload.sub),
        sessionRoom(user.sessions[0].id),
      ]);
    } catch (err) {
      // Expired/invalid token — treat the same as no token, stay anonymous.
      this.logger.debug(
        `Socket auth failed, staying anonymous: ${String(err)}`,
      );
    }
  }

  /** Drops the user's open sockets (all instances, via the Redis adapter). */
  disconnectUser(userId: string): void {
    this.server.in(userRoom(userId)).disconnectSockets(true);
  }

  /** Drops the sockets of ended sessions (all instances). */
  disconnectSessions(sessionIds: string[]): void {
    if (sessionIds.length === 0) return;
    this.server.in(sessionIds.map(sessionRoom)).disconnectSockets(true);
  }

  emitToUser(userId: string, notification: unknown): void {
    this.server
      .to(userRoom(userId))
      .emit(SOCKET_EVENTS.NotificationCreated, notification);
  }
}
