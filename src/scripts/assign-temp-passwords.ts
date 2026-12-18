/**
 * One-off: gives every account without a password a temporary one, so people
 * from before passwords existed can sign in. The panel then asks them to
 * change it. Accounts that already have a password are left alone, so running
 * it again is harmless.
 *
 *   local:  TEMP_PASSWORD='…' npx ts-node src/scripts/assign-temp-passwords.ts
 *   server: docker exec -e TEMP_PASSWORD='…' vea-api node dist/src/scripts/assign-temp-passwords.js
 *
 * ONLY_EMAIL=<address> limits it to one account (e.g. a separate password
 * for the superadmin).
 */
import 'dotenv/config';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword } from '../auth/password';

async function main(): Promise<void> {
  const password = process.env.TEMP_PASSWORD;
  if (!password || password.length < 8) {
    throw new Error('Set TEMP_PASSWORD (at least 8 characters)');
  }
  const email = process.env.ONLY_EMAIL?.toLowerCase();
  const prisma = new PrismaService();
  try {
    const users = await prisma.user.findMany({
      where: { credential: null, ...(email && { email }) },
      select: { id: true, email: true, role: true },
    });
    for (const user of users) {
      await prisma.passwordCredential.create({
        data: {
          userId: user.id,
          passwordHash: await hashPassword(password),
          temporary: true,
        },
      });
      console.log(`${user.role}\t${user.email}`);
    }
    console.log(`${users.length} account(s) got the temporary password`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
