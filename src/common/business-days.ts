// "2 iş günü" for bank-transfer reservations. Weekends are counted in Turkey's
// time (UTC+3 all year since 2016, no DST), whatever the server's own time
// zone. Public holidays are not known here: a reservation over a holiday is
// that much shorter in practice (the gallery can still confirm a late
// transfer by hand before the sweep runs, or refund it).

const TURKEY_OFFSET_MS = 3 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

function turkeyWeekday(date: Date): number {
  return new Date(date.getTime() + TURKEY_OFFSET_MS).getUTCDay();
}

function isWeekend(date: Date): boolean {
  const day = turkeyWeekday(date);
  return day === 0 || day === 6;
}

/**
 * `days` business days after `from`, same time of day: Friday 15:00 + 2 →
 * Tuesday 15:00. Started on a weekend, counting begins from Monday's same
 * time, so Saturday + 2 → Tuesday too.
 */
export function addBusinessDays(from: Date, days: number): Date {
  let current = new Date(from.getTime());
  let added = 0;
  while (added < days) {
    current = new Date(current.getTime() + DAY_MS);
    if (!isWeekend(current)) added += 1;
  }
  return current;
}
