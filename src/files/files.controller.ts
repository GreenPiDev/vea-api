import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { R2Service } from '../common/r2/r2.service';

// R2's public r2.dev domain is unreliable for real browsers
// (ERR_SSL_PROTOCOL_ERROR) and has no CORS support for the bucket admin
// scope this app's R2 token has, so image bytes are proxied through our
// own (already-TLS-terminated, already-CORS-configured) domain instead.
// Public/unauthenticated — same visibility model as GET /exhibitions,
// artwork images are meant to be publicly viewable.
// Own rate limit, well above the global one (RATE_LIMIT_MAX, 60/min): opening
// an exhibition fetches every artwork image (+ thumbnails) at once, so a few
// page reloads — or several visitors behind one shared IP at an event — used
// to hit 429 and the 3D scene silently dropped the works. Still bounded, since
// every request streams bytes from R2 through this server.
// Overridable with FILES_RATE_LIMIT_MAX (validated in env.validation.ts), e.g.
// raised for a launch event where dozens of visitors share the venue's IP.
// Read per request from process.env rather than baked into the decorator at
// import time, so it doesn't depend on module load order vs. ConfigModule.
export const FILES_RATE_LIMIT_DEFAULT = 600;
export const FILES_RATE_LIMIT_TTL = 60_000;

export function resolveFilesRateLimit(
  env: Record<string, string | undefined> = process.env,
): number {
  const value = Number(env.FILES_RATE_LIMIT_MAX);
  return Number.isFinite(value) && value >= 1
    ? value
    : FILES_RATE_LIMIT_DEFAULT;
}

@Throttle({
  default: {
    limit: () => resolveFilesRateLimit(),
    ttl: FILES_RATE_LIMIT_TTL,
  },
})
@Controller('files')
export class FilesController {
  constructor(private readonly r2: R2Service) {}

  @Get()
  async getFile(
    @Query('key') key: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    if (!key || !key.startsWith('VEA/')) {
      throw new BadRequestException('Invalid key');
    }
    const { body, contentType } = await this.r2.getObject(key);
    res.set({
      'Content-Type': contentType ?? 'application/octet-stream',
      // Keys are content-addressed (random UUID filename, never reused),
      // so the response can be cached forever.
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return new StreamableFile(body);
  }
}
