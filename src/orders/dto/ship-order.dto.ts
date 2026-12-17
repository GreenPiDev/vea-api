import { IsIn, IsString, Length, Matches } from 'class-validator';
import { CARRIER_CODES } from '../carriers';

export class ShipOrderDto {
  @IsIn(CARRIER_CODES)
  carrier: string;

  // Letters, digits, dashes and spaces — real tracking numbers (e.g. UPS
  // "1Z…", PTT "RR…TR"). Spaces are kept as typed; the link encodes them.
  @IsString()
  @Length(3, 60)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 -]*$/)
  trackingNumber: string;
}
