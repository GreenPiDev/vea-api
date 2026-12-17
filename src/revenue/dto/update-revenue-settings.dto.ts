import { IsInt, IsObject, Max, Min } from 'class-validator';

/** A new rate set. Percentages travel as basis points (8000 = 80 %). */
export class UpdateRevenueSettingsDto {
  @IsInt()
  @Min(0)
  @Max(10_000)
  artistShareBps!: number;

  @IsInt()
  @Min(0)
  @Max(9_999)
  cardFeeBps!: number;

  /** { TRY: 25, EUR: 0, … } — minor units per supported currency. */
  @IsObject()
  cardFixedFees!: Record<string, number>;

  @IsInt()
  @Min(0)
  @Max(10_000)
  buyerFeeShareBps!: number;

  @IsInt()
  @Min(0)
  @Max(10_000)
  agoraShareBps!: number;

  @IsInt()
  @Min(0)
  @Max(10_000)
  greenPiTaxBps!: number;
}
