import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, Matches } from 'class-validator';

/** Trimmed, 1–max characters (whitespace only doesn't count). */
export function TrimmedText(max: number, min = 1) {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    Length(min, max),
  );
}

/** Accounts are looked up by e-mail: "Ada@X.com " and "ada@x.com" are one. */
export function NormalizedEmail() {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim().toLowerCase() : value,
    ),
    IsEmail(),
  );
}

/** E.164, e.g. +905551234567. */
export function E164Phone() {
  return Matches(/^\+[1-9]\d{7,14}$/, {
    message: 'phone must be an international number (+905551234567)',
  });
}

export function ZipCode() {
  return Matches(/^[A-Za-z0-9 -]{3,10}$/);
}
