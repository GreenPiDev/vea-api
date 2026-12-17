import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { UserAdminService } from './user-admin.service';
import {
  CustomersQueryDto,
  SetUserActiveDto,
  UsersQueryDto,
} from './dto/users-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

// SUPERADMIN by default; only the read-only customer list is opened to the
// gallery admin.
@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPERADMIN)
export class UserAdminController {
  constructor(private readonly users: UserAdminService) {}

  @Get()
  listUsers(@Query() query: UsersQueryDto) {
    return this.users.listUsers(query);
  }

  @Get('customers')
  @Roles(UserRole.GALLERY_ADMIN)
  listCustomers(@Query() query: CustomersQueryDto) {
    return this.users.listCustomers(query);
  }

  @Patch(':id/active')
  setActive(@Param('id') id: string, @Body() dto: SetUserActiveDto) {
    return this.users.setActive(id, dto.active);
  }
}
