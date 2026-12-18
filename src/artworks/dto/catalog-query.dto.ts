import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { ArtworkCategory, ArtworkOrientation } from '@prisma/client';
import { PagedQueryDto } from '../../common/pagination/paged-query.dto';
import {
  SUPPORTED_CURRENCIES,
  type SupportedCurrency,
} from '../../common/currencies';

export const CATALOG_SORTS = ['newest', 'priceAsc', 'priceDesc'] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];

/** By the longer side: small up to 60 cm, medium up to 120 cm, large above. */
export const CATALOG_SIZES = ['small', 'medium', 'large'] as const;
export type CatalogSize = (typeof CATALOG_SIZES)[number];

/** search: artwork title, credited artist name, technique. */
export class CatalogQueryDto extends PagedQueryDto {
  @IsOptional()
  @IsEnum(ArtworkCategory)
  category?: ArtworkCategory;

  @IsOptional()
  @IsEnum(ArtworkOrientation)
  orientation?: ArtworkOrientation;

  @IsOptional()
  @IsIn(CATALOG_SIZES)
  size?: CatalogSize;

  // What the price limits are given in — not a filter: works priced in another
  // currency are compared at today's rate.
  @ValidateIf(
    (q: CatalogQueryDto) =>
      q.currency !== undefined ||
      q.minPrice !== undefined ||
      q.maxPrice !== undefined,
  )
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: SupportedCurrency;

  /** Minor units, like Artwork.priceAmount. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  minPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  maxPrice?: number;

  /** forSale leaves the sold works out; otherwise they come last. */
  @IsOptional()
  @IsIn(['forSale'])
  availability?: 'forSale';

  @IsOptional()
  @IsIn(CATALOG_SORTS)
  sort: CatalogSort = 'newest';
}
