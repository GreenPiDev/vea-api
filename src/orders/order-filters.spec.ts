import { orderFilters, stageWhere } from './order-filters';

describe('order filters', () => {
  it('no filter → no condition', () => {
    expect(orderFilters({})).toEqual([]);
  });

  it('a refund wins over the status; other stages exclude refunds', () => {
    expect(stageWhere('refunded')).toEqual({
      transaction: { status: 'REFUNDED' },
    });
    expect(stageWhere('delivered')).toEqual({
      AND: [
        { status: { in: ['DELIVERED', 'RELEASED'] } },
        { NOT: { transaction: { status: 'REFUNDED' } } },
      ],
    });
  });

  it('combines stage, payment method and payout as separate conditions', () => {
    expect(
      orderFilters({
        stage: 'toShip',
        paymentMethod: 'BANK_TRANSFER',
        payout: 'paid',
      }),
    ).toEqual([
      expect.objectContaining({ AND: expect.anything() as unknown }),
      { transaction: { provider: 'bank_transfer' } },
      { payout: { isNot: null } },
    ]);
  });

  it('payout due = completed, not refunded, nothing sent yet', () => {
    expect(orderFilters({ payout: 'due' })).toEqual([
      {
        AND: [
          { status: 'RELEASED', payout: null },
          { NOT: { transaction: { status: 'REFUNDED' } } },
        ],
      },
    ]);
  });
});
