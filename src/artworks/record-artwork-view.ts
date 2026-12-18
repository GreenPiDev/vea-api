import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { BID_WHERE } from '../offers/offer-rules';

/**
 * Counts one artwork view and returns the totals shown to visitors. The same
 * session counts once per artwork, wherever it was opened — in an exhibition
 * or on the artwork's own page (`exhibitionId: null`).
 */
export async function recordArtworkView(
  prisma: PrismaService,
  view: { exhibitionId: string | null; artworkId: string; sessionId: string },
): Promise<{ count: number; bidderCount: number }> {
  const { artworkId } = view;
  try {
    await prisma.visitEvent.create({
      data: { ...view, eventType: 'ARTWORK_VIEW' },
    });
  } catch (err) {
    const isDuplicate =
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002';
    if (!isDuplicate) throw err;
  }
  // bidderCount = distinct people who ever made an offer on the work (social
  // proof). Counted per buyer, not per offer: replacing an offer is still one
  // person. Only the number leaves the server — never who or how much.
  const [count, bidders] = await Promise.all([
    prisma.visitEvent.count({
      where: { artworkId, eventType: 'ARTWORK_VIEW' },
    }),
    prisma.offer.groupBy({
      by: ['buyerId'],
      // Bidders only — a direct purchase isn't a bid.
      where: { artworkId, ...BID_WHERE },
    }),
  ]);
  return { count, bidderCount: bidders.length };
}
