import { IsBoolean, IsOptional, Matches } from 'class-validator';

/** Optional on every way in — the mobile app sends neither. */
export class SignInContextDto {
  /** "Beni hatırla". */
  @IsOptional()
  @IsBoolean()
  remember?: boolean;

  /** Random id the browser keeps, to recognise a device it already knows. */
  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{8,64}$/)
  deviceId?: string;
}
