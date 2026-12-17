import { IsOptional, IsString, MaxLength } from 'class-validator';

export class PayArtistDto {
  // e.g. the bank's transfer receipt number — for the gallery's own records.
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}
