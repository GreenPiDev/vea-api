import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { OrdersService } from './orders.service';
import { ShipOrderDto } from './dto/ship-order.dto';
import { PayArtistDto } from './dto/pay-artist.dto';
import { OrdersQueryDto, SalesQueryDto } from './dto/orders-query.dto';
import { CARRIERS } from './carriers';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';

// Same buyer roles as offers/checkout: everyone but SUPERADMIN.
const BUYER_ROLES = [UserRole.VISITOR, UserRole.SELLER, UserRole.GALLERY_ADMIN];

@Controller('orders')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  // The ship form's carrier list — the backend is its single source.
  @Get('carriers')
  @Roles(UserRole.SELLER, UserRole.GALLERY_ADMIN)
  carriers() {
    return CARRIERS.map(({ code, name }) => ({ code, name }));
  }

  @Get('mine')
  @Roles(...BUYER_ROLES)
  listMine(@CurrentUser() user: JwtPayload, @Query() query: OrdersQueryDto) {
    return this.orders.listMine(user.sub, query);
  }

  @Get('sales')
  @Roles(UserRole.SELLER)
  listSales(@CurrentUser() user: JwtPayload, @Query() query: SalesQueryDto) {
    return this.orders.listSales(user.sub, query);
  }

  @Get('organization')
  @Roles(UserRole.GALLERY_ADMIN)
  listOrganization(
    @CurrentUser() user: JwtPayload,
    @Query() query: SalesQueryDto,
  ) {
    if (!user.organizationId) {
      throw new ForbiddenException(
        'This admin is not assigned to an organization',
      );
    }
    return this.orders.listOrganization(user.organizationId, query);
  }

  // Detail page: buyer view or seller view, whichever side the caller is on.
  // After the fixed paths above so "mine"/"sales"/… aren't taken as an id.
  @Get(':id')
  @Roles(...BUYER_ROLES)
  getOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.orders.getOne(id, user);
  }

  // Ship, or correct the tracking info until delivery (artist or gallery admin).
  @Patch(':id/shipment')
  @Roles(UserRole.SELLER, UserRole.GALLERY_ADMIN)
  ship(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ShipOrderDto,
  ) {
    return this.orders.ship(id, user, dto);
  }

  @Patch(':id/confirm-delivery')
  @Roles(...BUYER_ROLES)
  confirmDelivery(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.orders.confirmDelivery(id, user.sub);
  }

  // The gallery sent the artist their share of a completed sale.
  @Post(':id/payout')
  @Roles(UserRole.GALLERY_ADMIN)
  payArtist(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: PayArtistDto,
  ) {
    return this.orders.payArtist(id, user, dto.note);
  }

  @Post(':id/refund')
  @Roles(UserRole.GALLERY_ADMIN)
  refund(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.orders.refund(id, user);
  }
}
