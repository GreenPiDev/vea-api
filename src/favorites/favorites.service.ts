import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ArtworkStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NOTIFICATION_TYPES } from '../notifications/notification-types';
import { SOLD_FOR_DISPLAY_OFFER_WHERE } from '../offers/offer-rules';

// SOLD stays favoritable/visible (shown with a "sold" label); DRAFT/ARCHIVED
// artworks are not publicly visible at all.
const FAVORITABLE_STATUSES: ArtworkStatus[] = [
  'LISTED',
  'IN_EXHIBITION',
  'SOLD',
];

@Injectable()
export class FavoritesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // Idempotent: favoriting twice is a no-op (and does NOT re-notify the
  // artist) — createMany+skipDuplicates is race-free, unlike a
  // find-then-create, and its `count` tells new from already-favorited.
  async add(userId: string, role: UserRole, artworkId: string) {
    // SUPERADMIN is the platform owner, not a collector — no favorites page
    // exists for that role either (see vea-frontend's Dashboard.tsx).
    if (role === UserRole.SUPERADMIN) {
      throw new ForbiddenException('This role cannot favorite artworks');
    }
    const artwork = await this.prisma.artwork.findUnique({
      where: { id: artworkId },
      include: { artistProfile: true },
    });
    if (!artwork || !FAVORITABLE_STATUSES.includes(artwork.status)) {
      throw new NotFoundException('Artwork not found');
    }
    if (artwork.artistProfile.userId === userId) {
      throw new ForbiddenException('You cannot favorite your own artwork');
    }

    const { count } = await this.prisma.favoriteArtwork.createMany({
      data: [{ userId, artworkId }],
      skipDuplicates: true,
    });
    if (count > 0) {
      // Anonymous on purpose — the artist learns an artwork was favorited,
      // never by whom.
      await this.notifications.create(
        artwork.artistProfile.userId,
        NOTIFICATION_TYPES.ArtworkFavorited,
        { artworkId, artworkTitle: artwork.title },
      );
    }
    return { favorited: true };
  }

  // Idempotent too — removing a non-favorite is not an error.
  async remove(userId: string, artworkId: string) {
    await this.prisma.favoriteArtwork.deleteMany({
      where: { userId, artworkId },
    });
    return { favorited: false };
  }

  // Lightweight id list so every heart (artwork modal, lists) can render its
  // state from one cached request instead of one lookup per artwork.
  async findMineIds(userId: string) {
    const rows = await this.prisma.favoriteArtwork.findMany({
      where: { userId },
      select: { artworkId: true },
    });
    return rows.map((r) => r.artworkId);
  }

  // The favorites page. Unavailable artworks (archived/draft) are kept and
  // flagged rather than hidden or deleted, so the page can show an "no longer
  // available" card the user removes themselves — and a re-published artwork
  // simply becomes available again.
  async findMine(userId: string) {
    const rows = await this.prisma.favoriteArtwork.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        artwork: {
          include: {
            exhibitionLinks: {
              // Only a live, public exhibition is somewhere you can go see it.
              where: { exhibition: { deletedAt: null, status: 'ACTIVE' } },
              select: { exhibitionId: true },
              take: 1,
            },
            // Only existence matters (same informal "artist approved an
            // offer" signal as ArtworksService.findOneForView) — drives the
            // "sold" red dot without leaking any offer/buyer detail.
            offers: {
              where: SOLD_FOR_DISPLAY_OFFER_WHERE,
              select: { id: true },
              take: 1,
            },
          },
        },
      },
    });

    return rows.map(({ id, createdAt, artwork }) => {
      const { exhibitionLinks, offers, ...artworkFields } = artwork;
      return {
        id,
        createdAt,
        available: FAVORITABLE_STATUSES.includes(artwork.status),
        exhibitionId: exhibitionLinks[0]?.exhibitionId ?? null,
        artwork: { ...artworkFields, hasApprovedOffer: offers.length > 0 },
      };
    });
  }
}
