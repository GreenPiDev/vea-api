import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import type { Request, Response } from 'express';
import { CheckoutService } from './checkout.service';
import { PaymentService } from '../payments/payment.service';
import { IYZICO_WEBHOOK_SIGNATURE_HEADER } from '../payments/iyzico/webhook';
import { BuyNowDto } from './dto/buy-now.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';

@Controller()
export class CheckoutController {
  private readonly logger = new Logger(CheckoutController.name);

  constructor(
    private readonly checkout: CheckoutService,
    private readonly payments: PaymentService,
    private readonly config: ConfigService,
  ) {}

  // Public — whether to show "Hemen Al" (no buyer identity involved).
  @Get('artworks/:artworkId/buy-now')
  availability(@Param('artworkId') artworkId: string) {
    return this.checkout.getAvailability(artworkId);
  }

  // Same buyer roles as offers (product decision 2026-12-15): everyone but
  // SUPERADMIN. Returns the provider's payment page to send the browser to.
  @Post('artworks/:artworkId/buy-now')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.VISITOR, UserRole.SELLER, UserRole.GALLERY_ADMIN)
  buyNow(
    @CurrentUser() user: JwtPayload,
    @Param('artworkId') artworkId: string,
    @Body() dto: BuyNowDto,
    @Req() req: Request,
  ) {
    return this.checkout.startBuyNow(user.sub, artworkId, dto, clientIp(req));
  }

  // Bank transfer: a gallery admin saw the money arrive (matched by the
  // payment code) — the purchase is paid and moves on to shipping.
  @Post('payments/bank-transfer/:offerId/confirm')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.GALLERY_ADMIN)
  confirmBankTransfer(
    @CurrentUser() user: JwtPayload,
    @Param('offerId') offerId: string,
  ) {
    return this.checkout.confirmBankTransfer(offerId, user);
  }

  // Bank transfer not sent / not coming: the buyer or a gallery admin
  // releases the reservation.
  @Post('payments/bank-transfer/:offerId/cancel')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.VISITOR, UserRole.SELLER, UserRole.GALLERY_ADMIN)
  cancelBankTransfer(
    @CurrentUser() user: JwtPayload,
    @Param('offerId') offerId: string,
  ) {
    return this.checkout.cancelBankTransfer(offerId, user);
  }

  // iyzico posts the buyer's browser here (form-urlencoded, `token`) when the
  // payment page finishes. Nothing in the post is trusted. The browser is
  // redirected at once to the web app's result page (which polls the offer
  // until it settles) and the result is looked up server-side by token
  // afterwards: settling waits on iyzico, the DB lock, notifications and
  // mails, and the buyer used to sit on a blank page meanwhile.
  @Post('payments/iyzico/callback')
  async iyzicoCallback(
    @Body('token') token: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const valid =
      typeof token === 'string' && token.length > 0 && token.length <= 200;
    let offerId: string | null = null;
    if (valid) {
      try {
        offerId = await this.checkout.offerIdForToken(token);
      } catch (error) {
        this.logger.error(
          `iyzico callback lookup failed: ${(error as Error).message}`,
        );
      }
    }
    this.logger.log(
      offerId
        ? `iyzico callback for offer ${offerId}`
        : 'iyzico callback with an unknown token',
    );

    const base = (
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173'
    ).replace(/\/+$/, '');
    const query = offerId
      ? `offerId=${encodeURIComponent(offerId)}`
      : 'error=unknown';
    res.redirect(303, `${base}/payment/result?${query}`);

    if (offerId && valid) {
      // After the response. handleCallback logs its own settle errors; the
      // webhook and the expiry sweep look the payment up again regardless.
      void this.checkout.handleCallback(token).catch((error: unknown) => {
        this.logger.error(
          `iyzico callback settle failed: ${(error as Error).message}`,
        );
      });
    }
  }

  // iyzico's merchant notification (webhook, server to server, JSON). Set
  // in the iyzico panel: Ayarlar → İşyeri Ayarları → İşyeri bildirimleri.
  // It's a nudge, not a result: the checkout is looked up again by token.
  // iyzico retries until it gets a 2xx, so a known-but-failed settle still
  // answers 200 — the expiry sweep looks the payment up again anyway.
  @Post('payments/iyzico/webhook')
  @HttpCode(200)
  async iyzicoWebhook(
    @Body() body: unknown,
    @Headers(IYZICO_WEBHOOK_SIGNATURE_HEADER) signature: string | undefined,
  ): Promise<{ status: 'SUCCESS' }> {
    const notice = this.payments.readWebhook(body, signature);
    if (notice.kind === 'rejected') {
      this.logger.warn(`iyzico webhook rejected: ${notice.reason}`);
      throw new UnauthorizedException();
    }
    if (notice.kind === 'checkout') {
      this.logger.log(
        `iyzico webhook for offer ${notice.reference} (${notice.signed ? 'signed' : 'unsigned'})`,
      );
      if (!notice.signed) {
        this.logger.warn('iyzico webhook without X-IYZ-SIGNATURE-V3');
      }
      try {
        const known = await this.checkout.handleWebhook(
          notice.token,
          notice.reference,
        );
        if (!known) this.logger.warn('iyzico webhook for an unknown checkout');
      } catch (error) {
        this.logger.error(
          `iyzico webhook settle failed: ${(error as Error).message}`,
        );
      }
    }
    return { status: 'SUCCESS' };
  }
}

// req.ip honours `trust proxy` (main.ts). iyzico wants a plain IPv4/IPv6
// address, not the IPv4-mapped form Node reports on dual-stack sockets.
function clientIp(req: Request): string {
  const ip = req.ip ?? '';
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip || '127.0.0.1';
}
