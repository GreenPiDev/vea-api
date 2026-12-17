import { IsString, Length } from 'class-validator';
import { IsIban } from '../../common/is-iban.decorator';

// Where the gallery sends the artist's share of their sales.
export class UpdatePayoutAccountDto {
  // As on the account — the gallery's bank checks it against the IBAN.
  @IsString()
  @Length(2, 140)
  accountHolder: string;

  @IsIban()
  iban: string;
}
