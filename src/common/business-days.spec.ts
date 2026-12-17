import { addBusinessDays } from './business-days';

// Times are written in Turkey's time (+03:00).
const tr = (iso: string) => new Date(`${iso}+03:00`);

describe('addBusinessDays (Turkey time)', () => {
  it.each([
    ['Monday 10:00', '2026-12-14T10:00:00', '2026-12-16T10:00:00'],
    ['Thursday 15:00', '2026-12-17T15:00:00', '2026-12-21T15:00:00'],
    ['Friday 15:00', '2026-12-18T15:00:00', '2026-12-22T15:00:00'],
    ['Saturday 11:00', '2026-12-19T11:00:00', '2026-12-22T11:00:00'],
    ['Sunday 23:30', '2026-12-20T23:30:00', '2026-12-22T23:30:00'],
  ])('%s + 2 business days', (_, from, expected) => {
    expect(addBusinessDays(tr(from), 2)).toEqual(tr(expected));
  });

  it("uses Turkey's calendar day, not UTC: Friday 01:00 TR is still Thursday in UTC", () => {
    // 2026-12-18 01:00 +03:00 = 2026-12-17 22:00Z (Thursday in UTC).
    expect(addBusinessDays(tr('2026-12-18T01:00:00'), 1)).toEqual(
      tr('2026-12-21T01:00:00'),
    );
  });
});
