import { plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsString,
  IsOptional,
  Min,
  validateSync,
} from 'class-validator';

enum Environment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

class EnvironmentVariables {
  @IsEnum(Environment)
  @IsOptional()
  NODE_ENV: Environment = Environment.Development;

  @IsNumber()
  @Min(0)
  @IsOptional()
  PORT: number = 3000;

  @IsString()
  DATABASE_URL: string;

  @IsString()
  JWT_SECRET: string;

  // "true": the API returns each one-time code in its response, for local work
  // without a mail provider. Refused in production — see validate().
  @IsString()
  @IsOptional()
  AUTH_ECHO_CODES?: string;

  // Any SMTP provider (Resend, Brevo, SES…). SMTP_HOST unset = no mail goes
  // out, messages are only logged (src/mail/).
  @IsString()
  @IsOptional()
  SMTP_HOST?: string;

  @IsNumber()
  @IsOptional()
  SMTP_PORT: number = 587;

  @IsString()
  @IsOptional()
  SMTP_USER?: string;

  @IsString()
  @IsOptional()
  SMTP_PASS?: string;

  // e.g. "Viex <no-reply@example.com>", on a domain verified at the provider.
  @IsString()
  @IsOptional()
  MAIL_FROM?: string;

  @IsString()
  @IsOptional()
  REDIS_URL: string = 'redis://localhost:6379';

  // Comma-separated list of allowed frontend origins (REST CORS + WebSocket
  // gateways) — see src/config/cors-origins.ts. Defaults to the Vite dev
  // server origin when unset.
  @IsString()
  @IsOptional()
  CORS_ORIGIN?: string;

  @IsString()
  @IsOptional()
  R2_ACCOUNT_ID?: string;

  @IsString()
  @IsOptional()
  R2_ACCESS_KEY_ID?: string;

  @IsString()
  @IsOptional()
  R2_SECRET_ACCESS_KEY?: string;

  @IsString()
  @IsOptional()
  R2_BUCKET_NAME?: string;

  // This app's own public base URL — used to build /files?key=... links
  // (see FileUrlService) instead of R2's unreliable r2.dev public domain.
  @IsString()
  @IsOptional()
  API_PUBLIC_URL?: string;

  // Global ThrottlerModule limit (requests per IP per 60s), see app.module.ts.
  // Overridable so a load test can raise it temporarily without a code change.
  @IsNumber()
  @Min(1)
  @IsOptional()
  RATE_LIMIT_MAX: number = 60;

  // GET /files (image proxy) limit, requests per IP per 60s — see
  // files.controller.ts. Separate from RATE_LIMIT_MAX because one exhibition
  // load fetches every artwork image at once; raise it for events where many
  // visitors share one IP (venue Wi-Fi).
  @IsNumber()
  @Min(1)
  @IsOptional()
  FILES_RATE_LIMIT_MAX: number = 600;

  // iyzico (src/payments/). Both keys unset = direct purchase disabled
  // ("Hemen Al" reports unavailable), everything else keeps working.
  @IsString()
  @IsOptional()
  IYZICO_API_KEY?: string;

  @IsString()
  @IsOptional()
  IYZICO_SECRET_KEY?: string;

  // Defaults to the sandbox so a missing setting can never charge real
  // cards; production sets https://api.iyzipay.com explicitly.
  @IsString()
  @IsOptional()
  IYZICO_BASE_URL: string = 'https://sandbox-api.iyzipay.com';

  // The web app's public base URL — the payment callback redirects the
  // buyer's browser back to `${FRONTEND_URL}/payment/result`.
  @IsString()
  @IsOptional()
  FRONTEND_URL: string = 'http://localhost:5173';

  // Max size of the pg.Pool the Prisma driver adapter wraps, see prisma.service.ts.
  @IsNumber()
  @Min(1)
  @IsOptional()
  DB_POOL_MAX: number = 10;
}

export function validate(config: Record<string, unknown>) {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });

  if (errors.length > 0) {
    throw new Error(`Ortam değişkenleri geçersiz:\n${errors.toString()}`);
  }
  if (
    validated.NODE_ENV === Environment.Production &&
    validated.AUTH_ECHO_CODES === 'true'
  ) {
    throw new Error('AUTH_ECHO_CODES production ortamında açılamaz');
  }
  if (validated.SMTP_HOST && !validated.MAIL_FROM) {
    throw new Error('SMTP_HOST tanımlıysa MAIL_FROM da tanımlanmalı');
  }
  return validated;
}
