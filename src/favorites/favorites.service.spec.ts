import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { FavoritesService } from './favorites.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('FavoritesService', () => {
  const buyerId = 'user-buyer';
  const artistUserId = 'user-artist';

  let prisma: {
    artwork: { findUnique: jest.Mock };
    favoriteArtwork: {
      createMany: jest.Mock;
      deleteMany: jest.Mock;
      findMany: jest.Mock;
    };
  };
  let notifications: { create: jest.Mock };
  let service: FavoritesService;

  const artwork = (status: string, ownerId = artistUserId) => ({
    id: 'artwork-1',
    title: 'Sunset',
    status,
    artistProfile: { userId: ownerId },
  });

  beforeEach(() => {
    prisma = {
      artwork: { findUnique: jest.fn() },
      favoriteArtwork: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn(),
      },
    };
    notifications = { create: jest.fn().mockResolvedValue(undefined) };
    service = new FavoritesService(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
    );
  });

  describe('add', () => {
    it('favorites a listed artwork and notifies the artist anonymously', async () => {
      prisma.artwork.findUnique.mockResolvedValue(artwork('IN_EXHIBITION'));

      await expect(
        service.add(buyerId, 'VISITOR', 'artwork-1'),
      ).resolves.toEqual({ favorited: true });

      expect(prisma.favoriteArtwork.createMany).toHaveBeenCalledWith({
        data: [{ userId: buyerId, artworkId: 'artwork-1' }],
        skipDuplicates: true,
      });
      expect(notifications.create).toHaveBeenCalledWith(
        artistUserId,
        'ARTWORK_FAVORITED',
        { artworkId: 'artwork-1', artworkTitle: 'Sunset' },
      );
    });

    it('does not re-notify when the artwork was already favorited', async () => {
      prisma.artwork.findUnique.mockResolvedValue(artwork('LISTED'));
      prisma.favoriteArtwork.createMany.mockResolvedValue({ count: 0 });

      await expect(
        service.add(buyerId, 'VISITOR', 'artwork-1'),
      ).resolves.toEqual({ favorited: true });
      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('allows favoriting a SOLD artwork', async () => {
      prisma.artwork.findUnique.mockResolvedValue(artwork('SOLD'));
      await service.add(buyerId, 'VISITOR', 'artwork-1');
      expect(prisma.favoriteArtwork.createMany).toHaveBeenCalled();
    });

    it.each(['DRAFT', 'ARCHIVED'])('404s for a %s artwork', async (status) => {
      prisma.artwork.findUnique.mockResolvedValue(artwork(status));
      await expect(
        service.add(buyerId, 'VISITOR', 'artwork-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.favoriteArtwork.createMany).not.toHaveBeenCalled();
    });

    it('404s for an unknown artwork', async () => {
      prisma.artwork.findUnique.mockResolvedValue(null);
      await expect(
        service.add(buyerId, 'VISITOR', 'nope'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects favoriting your own artwork', async () => {
      prisma.artwork.findUnique.mockResolvedValue(
        artwork('LISTED', artistUserId),
      );
      await expect(
        service.add(artistUserId, 'SELLER', 'artwork-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.favoriteArtwork.createMany).not.toHaveBeenCalled();
    });

    it('rejects SUPERADMIN before touching the database', async () => {
      await expect(
        service.add('root', 'SUPERADMIN', 'artwork-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.artwork.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('deletes only the caller’s own favorite row (idempotent)', async () => {
      await expect(service.remove(buyerId, 'artwork-1')).resolves.toEqual({
        favorited: false,
      });
      expect(prisma.favoriteArtwork.deleteMany).toHaveBeenCalledWith({
        where: { userId: buyerId, artworkId: 'artwork-1' },
      });
    });
  });

  describe('findMineIds', () => {
    it('returns the bare artwork ids', async () => {
      prisma.favoriteArtwork.findMany.mockResolvedValue([
        { artworkId: 'a' },
        { artworkId: 'b' },
      ]);
      await expect(service.findMineIds(buyerId)).resolves.toEqual(['a', 'b']);
    });
  });

  describe('findMine', () => {
    const row = (status: string, exhibitionIds: string[]) => ({
      id: 'fav-1',
      createdAt: new Date('2026-12-01'),
      artwork: {
        id: 'artwork-1',
        status,
        offers: [] as { id: string }[],
        exhibitionLinks: exhibitionIds.map((exhibitionId) => ({
          exhibitionId,
        })),
      },
    });

    it('flags live artworks available and links their active exhibition', async () => {
      prisma.favoriteArtwork.findMany.mockResolvedValue([
        row('IN_EXHIBITION', ['ex-1']),
      ]);
      const [fav] = await service.findMine(buyerId);
      expect(fav.available).toBe(true);
      expect(fav.exhibitionId).toBe('ex-1');
      expect(fav.artwork).not.toHaveProperty('exhibitionLinks');
    });

    it('exposes an approved offer as a plain hasApprovedOffer boolean, not the offers', async () => {
      const withOffer = row('IN_EXHIBITION', ['ex-1']);
      withOffer.artwork.offers = [{ id: 'offer-1' }];
      prisma.favoriteArtwork.findMany.mockResolvedValue([
        withOffer,
        row('IN_EXHIBITION', ['ex-1']),
      ]);
      const [sold, open] = await service.findMine(buyerId);
      expect(sold.artwork.hasApprovedOffer).toBe(true);
      expect(open.artwork.hasApprovedOffer).toBe(false);
      expect(sold.artwork).not.toHaveProperty('offers');
    });

    it('keeps archived artworks but flags them unavailable', async () => {
      prisma.favoriteArtwork.findMany.mockResolvedValue([
        row('ARCHIVED', []),
      ]);
      const [fav] = await service.findMine(buyerId);
      expect(fav.available).toBe(false);
      expect(fav.exhibitionId).toBeNull();
    });

    it('has no exhibition link for a listed artwork not in an active exhibition', async () => {
      prisma.favoriteArtwork.findMany.mockResolvedValue([row('LISTED', [])]);
      const [fav] = await service.findMine(buyerId);
      expect(fav.available).toBe(true);
      expect(fav.exhibitionId).toBeNull();
    });
  });
});
