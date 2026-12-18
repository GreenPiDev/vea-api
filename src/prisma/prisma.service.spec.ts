import 'dotenv/config';
import { PrismaService } from './prisma.service';

// The omit happens inside Prisma's engine, so a mock can't prove it: runs
// against the local Postgres, and is skipped where there is none configured.
const withDatabase = process.env.DATABASE_URL ? describe : describe.skip;

withDatabase('PrismaService private fields', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });
  afterAll(() => prisma.$disconnect());

  // Rolled back, so nothing is left behind.
  it('leaves the payout account out of an include, and gives it when asked by name', async () => {
    const rollback = new Error('rollback');
    await prisma
      .$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: `private-fields-${Date.now()}@test.local`,
            artistProfile: {
              create: {
                displayName: 'Test',
                payoutIban: 'TR00',
                payoutAccountHolder: 'Test',
              },
            },
          },
          include: { artistProfile: true },
        });
        expect(user.artistProfile).toHaveProperty('displayName', 'Test');
        expect(user.artistProfile).not.toHaveProperty('payoutIban');
        expect(user.artistProfile).not.toHaveProperty('payoutAccountHolder');

        const named = await tx.artistProfile.findUnique({
          where: { userId: user.id },
          select: { payoutIban: true },
        });
        expect(named).toEqual({ payoutIban: 'TR00' });

        const own = await tx.artistProfile.findUnique({
          where: { userId: user.id },
          omit: { payoutIban: false },
        });
        expect(own).toHaveProperty('payoutIban', 'TR00');
        throw rollback;
      })
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });
  });
});
