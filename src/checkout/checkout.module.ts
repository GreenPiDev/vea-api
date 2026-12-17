import { Module } from '@nestjs/common';
import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';
import { CheckoutExpiry } from './checkout-expiry';
import { PaymentModule } from '../payments/payment.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { MailModule } from '../mail/mail.module';
import { BankAccountsModule } from '../bank-accounts/bank-accounts.module';
import { RevenueModule } from '../revenue/revenue.module';

// Direct purchase ("Hemen Al") — see CheckoutService. Kept out of
// OffersModule: it writes offers through the same rules (offers/offer-rules)
// but owns the provider round-trip, the callback and the expiry sweep.
@Module({
  imports: [
    PaymentModule,
    NotificationsModule,
    OrganizationsModule,
    RealtimeModule,
    MailModule,
    BankAccountsModule,
    RevenueModule,
  ],
  controllers: [CheckoutController],
  providers: [CheckoutService, CheckoutExpiry],
})
export class CheckoutModule {}
