import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

// The artist's bank account. Left out of every query unless asked for by name
// (a `select`, or `omit: { payoutIban: false }`): `include: { artistProfile:
// true }` is used by public endpoints, and this once put IBANs in GET /artworks.
export const PRIVATE_FIELDS = {
  artistProfile: { payoutIban: true, payoutAccountHolder: true },
} as const;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    super({
      omit: PRIVATE_FIELDS,
      adapter: new PrismaPg({
        connectionString: process.env.DATABASE_URL,
        // node-postgres's pg.Pool (what this adapter wraps) defaults `max` to 10 regardless
        // of any `connection_limit` query param on DATABASE_URL — that param is a convention
        // of Prisma's own (non-adapter) connector, silently ignored here. Must be set explicitly.
        max: Number(process.env.DB_POOL_MAX) || 10,
      }),
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
