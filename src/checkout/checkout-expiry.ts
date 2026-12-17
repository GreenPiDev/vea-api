import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { CheckoutService } from './checkout.service';
import { PaymentService } from '../payments/payment.service';

const SWEEP_INTERVAL_MS = 60_000;

/**
 * Releases "Hemen Al" reservations whose payment never completed, and
 * completes ones whose callback never reached us (closed tab, network).
 * A plain interval, not a scheduler dependency: settling is idempotent under
 * the Artwork row lock, so several API instances sweeping at once is safe.
 */
@Injectable()
export class CheckoutExpiry implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CheckoutExpiry.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly checkout: CheckoutService,
    private readonly payments: PaymentService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || !this.payments.isEnabled()) return;
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    // Don't keep the process alive just for this.
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep() {
    if (this.running) return;
    this.running = true;
    try {
      await this.checkout.settleExpired();
    } catch (error) {
      this.logger.error(`Sweep failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
