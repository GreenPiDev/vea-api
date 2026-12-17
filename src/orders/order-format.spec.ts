import { shipByDeadline } from './order-format';

describe('shipByDeadline', () => {
  it('counts the promised business days from the payment', () => {
    // Thursday 12:00 Turkey time (09:00 UTC) + 3 → Tuesday 12:00.
    const heldAt = new Date('2026-12-17T09:00:00Z');
    expect(shipByDeadline(heldAt, 3)?.toISOString()).toBe(
      '2026-12-22T09:00:00.000Z',
    );
  });

  it('is null before the payment is confirmed or without a promise', () => {
    expect(shipByDeadline(null, 3)).toBeNull();
    expect(shipByDeadline(new Date(), null)).toBeNull();
  });
});
