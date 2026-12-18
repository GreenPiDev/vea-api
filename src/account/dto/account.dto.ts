import { IsBoolean, IsOptional } from 'class-validator';
import { PartialType } from '@nestjs/mapped-types';
import {
  E164Phone,
  TrimmedText,
  ZipCode,
} from '../../common/validation/contact-fields';

export class UpdateProfileDto {
  @TrimmedText(60)
  firstName: string;

  @TrimmedText(60)
  lastName: string;

  @E164Phone()
  phone: string;
}

export class CreateAddressDto {
  @TrimmedText(40)
  title: string;

  @TrimmedText(60)
  name: string;

  @TrimmedText(60)
  surname: string;

  @E164Phone()
  phone: string;

  @TrimmedText(300, 5)
  address: string;

  @TrimmedText(60)
  city: string;

  @TrimmedText(60)
  country: string;

  /** null clears it on an update. */
  @IsOptional()
  @ZipCode()
  zipCode?: string | null;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

// skipNullProperties off: only a missing field is skipped, `title: null` is a 400.
export class UpdateAddressDto extends PartialType(CreateAddressDto, {
  skipNullProperties: false,
}) {}
