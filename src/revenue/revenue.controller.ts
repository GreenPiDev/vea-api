import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  ParseEnumPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { RevenueService } from './revenue.service';
import { UpdateRevenueSettingsDto } from './dto/update-revenue-settings.dto';
import { SUPPORTED_CURRENCIES } from '../common/currencies';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';

const CURRENCY_ENUM = Object.fromEntries(
  SUPPORTED_CURRENCIES.map((c) => [c, c]),
);

/** Largest price the calculator takes, minor units (same cap as prices). */
const MAX_PREVIEW_AMOUNT = BigInt(Number.MAX_SAFE_INTEGER);

// "Gelir Dağılımı" — the gallery admins' revenue-sharing page.
@Controller('revenue')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.GALLERY_ADMIN)
export class RevenueController {
  constructor(private readonly revenue: RevenueService) {}

  @Get('settings')
  settings() {
    return this.revenue.getSettings();
  }

  @Put('settings')
  update(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateRevenueSettingsDto,
  ) {
    return this.revenue.updateSettings(dto, user.sub);
  }

  /** ?amount= (minor units) &currency= — a worked example at today's rates. */
  @Get('preview')
  preview(
    @Query('amount') amount: string,
    @Query('currency', new ParseEnumPipe(CURRENCY_ENUM)) currency: string,
  ) {
    if (!/^\d{1,16}$/.test(amount ?? '')) {
      throw new BadRequestException(
        'amount must be a whole number of minor units',
      );
    }
    const price = BigInt(amount);
    if (price <= 0n || price > MAX_PREVIEW_AMOUNT) {
      throw new BadRequestException('amount out of range');
    }
    return this.revenue.preview(price, currency);
  }

  @Get('report')
  report(@CurrentUser() user: JwtPayload) {
    if (!user.organizationId) {
      throw new ForbiddenException(
        'This admin is not assigned to an organization',
      );
    }
    return this.revenue.report(user.organizationId);
  }
}
