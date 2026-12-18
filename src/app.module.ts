import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { validate } from './config/env.validation';
import { PrismaModule } from './prisma/prisma.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { AccountModule } from './account/account.module';
import { UsersModule } from './users/users.module';
import { UserAdminModule } from './user-admin/user-admin.module';
import { ArtistProfilesModule } from './artist-profiles/artist-profiles.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { ArtworksModule } from './artworks/artworks.module';
import { ExhibitionsModule } from './exhibitions/exhibitions.module';
import { ExhibitionTemplatesModule } from './exhibition-templates/exhibition-templates.module';
import { FurnitureAssetsModule } from './furniture-assets/furniture-assets.module';
import { OffersModule } from './offers/offers.module';
import { CheckoutModule } from './checkout/checkout.module';
import { OrdersModule } from './orders/orders.module';
import { BankAccountsModule } from './bank-accounts/bank-accounts.module';
import { RevenueModule } from './revenue/revenue.module';
import { RealtimeModule } from './realtime/realtime.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ArtworkRemovalRequestsModule } from './artwork-removal-requests/artwork-removal-requests.module';
import { FilesModule } from './files/files.module';
import { FavoritesModule } from './favorites/favorites.module';
import { QuestionsModule } from './questions/questions.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate,
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          { ttl: 60_000, limit: config.get<number>('RATE_LIMIT_MAX', 60) },
        ],
      }),
    }),
    PrismaModule,
    HealthModule,
    UsersModule,
    UserAdminModule,
    AuthModule,
    AccountModule,
    ArtistProfilesModule,
    OrganizationsModule,
    ArtworksModule,
    ExhibitionsModule,
    ExhibitionTemplatesModule,
    FurnitureAssetsModule,
    OffersModule,
    CheckoutModule,
    OrdersModule,
    BankAccountsModule,
    RevenueModule,
    RealtimeModule,
    NotificationsModule,
    ArtworkRemovalRequestsModule,
    FilesModule,
    FavoritesModule,
    QuestionsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
