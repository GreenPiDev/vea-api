import { IsBoolean, IsEnum, IsIn, IsOptional } from 'class-validator';
import { UserRole } from '@prisma/client';
import { PagedQueryDto } from '../../common/pagination/paged-query.dto';

// Values are mirrored by hand in vea-frontend's lib/api/domains/users.ts.

export const ACCOUNT_STATUS_FILTERS = ['active', 'inactive'] as const;
export type AccountStatusFilter = (typeof ACCOUNT_STATUS_FILTERS)[number];

export const CUSTOMER_ACTIVITY_FILTERS = [
  'purchased',
  'refunded',
  'offer-only',
] as const;
export type CustomerActivityFilter = (typeof CUSTOMER_ACTIVITY_FILTERS)[number];

/** search: email, name, phone. */
export class UsersQueryDto extends PagedQueryDto {
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @IsIn(ACCOUNT_STATUS_FILTERS)
  status?: AccountStatusFilter;
}

export class CustomersQueryDto extends PagedQueryDto {
  @IsOptional()
  @IsIn(ACCOUNT_STATUS_FILTERS)
  status?: AccountStatusFilter;

  @IsOptional()
  @IsIn(CUSTOMER_ACTIVITY_FILTERS)
  activity?: CustomerActivityFilter;
}

export class SetUserActiveDto {
  @IsBoolean()
  active: boolean;
}
