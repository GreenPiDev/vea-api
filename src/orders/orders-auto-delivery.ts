import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { OrdersService } from './orders.service';

const SWEEP_INTERVAL_MS = 60 * 60_000;

/**
 * Completes shipped orders the buyer never confirmed, DELIVERY_AUTO_CONFIRM_DAYS
 * after shipping. Hourly is plenty for a 14-day window; the guarded status
 * update makes several API instances sweeping at once harmless.
 */
@Injectable()
export class OrdersAutoDelivery
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(OrdersAutoDelivery.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly orders: OrdersService) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep() {
    if (this.running) return;
    this.running = true;
    try {
      const completed = await this.orders.autoConfirmDue();
      if (completed > 0) {
        this.logger.log(`Auto-confirmed delivery of ${completed} order(s)`);
      }
    } catch (error) {
      this.logger.error(`Sweep failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
