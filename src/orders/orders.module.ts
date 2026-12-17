import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrdersAutoDelivery } from './orders-auto-delivery';
import { PaymentModule } from '../payments/payment.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { MailModule } from '../mail/mail.module';
import { BankAccountsModule } from '../bank-accounts/bank-accounts.module';

// After-payment steps of a purchase (ship → deliver → complete, refund) —
// see OrdersService. Checkout (src/checkout/) creates the paid order.
@Module({
  imports: [
    PaymentModule,
    NotificationsModule,
    OrganizationsModule,
    MailModule,
    BankAccountsModule,
  ],
  controllers: [OrdersController],
  providers: [OrdersService, OrdersAutoDelivery],
})
export class OrdersModule {}
