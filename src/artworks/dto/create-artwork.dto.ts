import {
  ArtworkCategory,
  ArtworkConditionStatus,
  ArtworkOrientation,
} from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { SUPPORTED_CURRENCIES } from '../../common/currencies';
import { MAX_DISCOUNT_PERCENT } from '../../common/discount';
import {
  MAX_SHIPPING_DAYS,
  MIN_SHIPPING_DAYS,
} from '../../common/shipping-days';
import type { SupportedCurrency } from '../../common/currencies';

export class CreateArtworkDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  artistDisplayName: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  technique?: string;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(new Date().getFullYear())
  yearCreated?: number;

  @IsPositive()
  heightCm: number;

  @IsPositive()
  widthCm: number;

  @IsEnum(ArtworkOrientation)
  orientation: ArtworkOrientation;

  // Whether the artist's uploaded image already includes its own physical
  // frame. false means the 3D scene adds a default modern-black frame mesh
  // around the canvas (see vea-frontend's Artwork.tsx/backendAdapter.ts);
  // true means we render the image as-is and just say "framed" in the
  // artwork detail card, trusting the photo already shows a frame.
  @IsBoolean()
  framed: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  story?: string;

  @IsOptional()
  @IsEnum(ArtworkConditionStatus)
  conditionStatus?: ArtworkConditionStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  conditionNotes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsEnum(ArtworkCategory)
  category: ArtworkCategory;

  // Minor units, Postgres BIGINT. Capped at MAX_SAFE_INTEGER (not the
  // BIGINT max) so the value round-trips exactly as a JSON number — see
  // common/bigint-json.ts. Out-of-range input is a clear 400, never a DB 500.
  @IsInt()
  @IsPositive()
  @Max(Number.MAX_SAFE_INTEGER)
  priceAmount: number;

  // Whole-percent cap on how far a buyer's offer may undercut priceAmount —
  // omitted/undefined means no floor (see Artwork.maxDiscountPercent's
  // schema comment for the enforcement side, in OffersService.create).
  // Capped at MAX_DISCOUNT_PERCENT; UpdateArtworkDto inherits it, so an edit
  // above the cap is refused too.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_DISCOUNT_PERCENT, {
    message: `maxDiscountPercent must not be greater than ${MAX_DISCOUNT_PERCENT}`,
  })
  maxDiscountPercent?: number;

  // Most business days to hand the work to the carrier once paid. Optional
  // here (older clients, e.g. the mobile app, don't send it): the column
  // defaults to DEFAULT_SHIPPING_DAYS.
  @IsOptional()
  @IsInt()
  @Min(MIN_SHIPPING_DAYS)
  @Max(MAX_SHIPPING_DAYS)
  shippingDays?: number;

  @IsIn(SUPPORTED_CURRENCIES)
  currency: SupportedCurrency;

  @IsUrl({ require_tld: false })
  imageUrl: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  model3dUrl?: string;
}
