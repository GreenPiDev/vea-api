import { IsIn, IsOptional } from 'class-validator';
import { PagedQueryDto } from '../../common/pagination/paged-query.dto';
import {
  ORDER_PAYMENT_METHODS,
  ORDER_STAGES,
  PAYOUT_FILTERS,
  type OrderPaymentMethod,
  type OrderStage,
  type PayoutFilter,
} from '../order-filters';

/**
 * search: artwork title, artist, tracking number, transfer code — and on the
 * seller side the buyer (name, e-mail) and the delivery contact/city.
 * stage / paymentMethod: see order-filters.ts.
 */
export class OrdersQueryDto extends PagedQueryDto {
  @IsOptional()
  @IsIn(ORDER_STAGES)
  stage?: OrderStage;

  @IsOptional()
  @IsIn(ORDER_PAYMENT_METHODS)
  paymentMethod?: OrderPaymentMethod;
}

/** Seller tables: also whether the artist's share has been paid. */
export class SalesQueryDto extends OrdersQueryDto {
  @IsOptional()
  @IsIn(PAYOUT_FILTERS)
  payout?: PayoutFilter;
}
