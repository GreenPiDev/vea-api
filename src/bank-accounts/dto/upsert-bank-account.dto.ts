import { IsString, Length } from 'class-validator';
import { IsIban } from '../../common/is-iban.decorator';

export class UpsertBankAccountDto {
  @IsString()
  @Length(2, 100)
  bankName: string;

  // As it appears on the account — the buyer types it into the transfer.
  @IsString()
  @Length(2, 140)
  accountHolder: string;

  @IsIban()
  iban: string;
}
