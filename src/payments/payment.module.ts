import { Module } from '@nestjs/common';
import { PaymentService } from './payment.service';

// ConfigModule is global (app.module.ts), so ConfigService needs no import.
@Module({
  providers: [PaymentService],
  exports: [PaymentService],
})
export class PaymentModule {}
