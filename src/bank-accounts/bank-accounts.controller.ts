import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { BankAccountsService } from './bank-accounts.service';
import { UpsertBankAccountDto } from './dto/upsert-bank-account.dto';
import { SUPPORTED_CURRENCIES } from '../common/currencies';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';

const CURRENCY_ENUM = Object.fromEntries(
  SUPPORTED_CURRENCIES.map((c) => [c, c]),
);

// The admin's own gallery's accounts ("Banka Bilgileri"), one per currency.
@Controller('bank-accounts/mine')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.GALLERY_ADMIN)
export class BankAccountsController {
  constructor(private readonly accounts: BankAccountsService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.accounts.listForOrganization(orgOf(user));
  }

  @Put(':currency')
  upsert(
    @CurrentUser() user: JwtPayload,
    @Param('currency', new ParseEnumPipe(CURRENCY_ENUM)) currency: string,
    @Body() dto: UpsertBankAccountDto,
  ) {
    return this.accounts.upsert(orgOf(user), currency, dto);
  }

  @Delete(':currency')
  @HttpCode(204)
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('currency', new ParseEnumPipe(CURRENCY_ENUM)) currency: string,
  ) {
    return this.accounts.remove(orgOf(user), currency);
  }
}

function orgOf(user: JwtPayload): string {
  if (!user.organizationId) {
    throw new ForbiddenException(
      'This admin is not assigned to an organization',
    );
  }
  return user.organizationId;
}
