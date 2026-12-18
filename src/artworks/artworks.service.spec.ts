import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ArtworksService } from './artworks.service';
import { PrismaService } from '../prisma/prisma.service';
import { ArtistProfilesService } from '../artist-profiles/artist-profiles.service';
import { R2Service } from '../common/r2/r2.service';
import { FileUrlService } from '../common/r2/file-url.service';
import { ExchangeRatesService } from '../exchange-rates/exchange-rates.service';
import { ImageCompressionService } from '../common/image/image-compression.service';

const RATES = { TRY: 1, USD: 50, EUR: 60, GBP: 70 };

describe('ArtworksService', () => {
  const ownerUserId = 'user-owner';
  const otherUserId = 'user-other';
  const profile = {
    id: 'profile-1',
    userId: ownerUserId,
    displayName: 'Owner Artist',
  };

  let prisma: {
    artwork: {
      create: jest.Mock<Promise<unknown>, [unknown]>;
      findUnique: jest.Mock<Promise<unknown>, [unknown]>;
      findMany: jest.Mock<Promise<unknown>, [unknown]>;
      findFirst: jest.Mock<Promise<unknown>, [unknown]>;
      count: jest.Mock<Promise<number>, [unknown]>;
      update: jest.Mock<Promise<unknown>, [unknown]>;
    };
    exhibitionArtwork: {
      findFirst: jest.Mock<Promise<unknown>, [unknown]>;
    };
    $transaction: (queries: Promise<unknown>[]) => Promise<unknown[]>;
    user: {
      findUniqueOrThrow: jest.Mock<Promise<unknown>, [unknown]>;
    };
  };
  let artistProfiles: {
    getOwnOrThrow: jest.Mock<Promise<typeof profile>, [string]>;
  };
  let r2: {
    uploadBuffer: jest.Mock<Promise<string>, [Buffer, string, string, string]>;
  };
  let images: {
    compressToWebp: jest.Mock<Promise<unknown>, [Buffer]>;
  };
  const compressed = {
    buffer: Buffer.from('webp-bytes'),
    contentType: 'image/webp',
    extension: '.webp',
    width: 2048,
    height: 1536,
  };
  let service: ArtworksService;

  const artworkWithStatus = (status: string) => ({
    id: 'artwork-1',
    status,
    offers: [],
    artistProfile: { userId: ownerUserId },
  });

  beforeEach(() => {
    prisma = {
      artwork: {
        create: jest.fn<Promise<unknown>, [unknown]>().mockResolvedValue({}),
        findUnique: jest.fn<Promise<unknown>, [unknown]>(),
        findMany: jest.fn<Promise<unknown>, [unknown]>().mockResolvedValue([]),
        findFirst: jest.fn<Promise<unknown>, [unknown]>(),
        count: jest.fn<Promise<number>, [unknown]>().mockResolvedValue(0),
        update: jest.fn<Promise<unknown>, [unknown]>().mockResolvedValue({}),
      },
      exhibitionArtwork: {
        findFirst: jest
          .fn<Promise<unknown>, [unknown]>()
          .mockResolvedValue(null),
      },
      $transaction: (queries) => Promise.all(queries),
      user: {
        findUniqueOrThrow: jest
          .fn<Promise<unknown>, [unknown]>()
          .mockResolvedValue({ id: ownerUserId, name: 'Mustafa Akagündüz' }),
      },
    };
    artistProfiles = {
      getOwnOrThrow: jest
        .fn<Promise<typeof profile>, [string]>()
        .mockResolvedValue(profile),
    };
    r2 = {
      uploadBuffer: jest
        .fn<Promise<string>, [Buffer, string, string, string]>()
        .mockResolvedValue(
          'VEA/development/artworks/mustafa-akagunduz/abc.webp',
        ),
    };
    images = {
      compressToWebp: jest
        .fn<Promise<unknown>, [Buffer]>()
        .mockResolvedValue(compressed),
    };
    const fileUrl = {
      build: (key: string) => `https://api.test/files?key=${key}`,
    };
    service = new ArtworksService(
      prisma as unknown as PrismaService,
      artistProfiles as unknown as ArtistProfilesService,
      r2 as unknown as R2Service,
      fileUrl as unknown as FileUrlService,
      images as unknown as ImageCompressionService,
      { current: () => RATES } as unknown as ExchangeRatesService,
    );
  });

  describe('create', () => {
    it('attaches the caller-owned artistProfileId, not one from the DTO', async () => {
      await service.create(ownerUserId, { title: 'Untitled' } as never);

      expect(artistProfiles.getOwnOrThrow).toHaveBeenCalledWith(ownerUserId);
      const [args] = prisma.artwork.create.mock.calls[0] as [
        { data: { artistProfileId: string } },
      ];
      expect(args.data.artistProfileId).toBe(profile.id);
    });
  });

  describe('findOwn', () => {
    const listArgs = () =>
      prisma.artwork.findMany.mock.calls[0][0] as {
        where: Record<string, unknown>;
        skip: number;
        take: number;
      };

    it('returns the requested page with the total', async () => {
      prisma.artwork.count.mockResolvedValueOnce(45);

      const result = await service.findOwn(ownerUserId, {
        page: 3,
        pageSize: 20,
      });

      expect(result).toEqual({ items: [], total: 45, page: 3, pageSize: 20 });
      expect(listArgs()).toMatchObject({ skip: 40, take: 20 });
      expect(listArgs().where).toEqual({
        artistProfileId: profile.id,
        status: undefined,
      });
    });

    it('applies search and status to both the rows and the count', async () => {
      await service.findOwn(ownerUserId, {
        page: 1,
        pageSize: 20,
        search: 'deniz',
        status: 'LISTED',
      });

      const contains = { contains: 'deniz', mode: 'insensitive' };
      const where = {
        artistProfileId: profile.id,
        status: 'LISTED',
        OR: [
          { title: contains },
          { artistDisplayName: contains },
          { technique: contains },
        ],
      };
      expect(listArgs().where).toEqual(where);
      expect(prisma.artwork.count).toHaveBeenCalledWith({ where });
    });
  });

  describe('findOneOwn', () => {
    it('looks the work up among the caller-owned ones only', async () => {
      prisma.artwork.findFirst.mockResolvedValueOnce({ id: 'artwork-1' });

      await service.findOneOwn('artwork-1', ownerUserId);

      expect(prisma.artwork.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'artwork-1', artistProfileId: profile.id },
        }),
      );
    });

    it("404s on a missing or someone else's work", async () => {
      prisma.artwork.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.findOneOwn('artwork-1', ownerUserId),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findOneForView', () => {
    it('returns a LISTED artwork', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('LISTED'),
      );
      await expect(service.findOneForView('artwork-1')).resolves.toBeDefined();
    });

    it('reports hasApprovedOffer: false when no offer has an artist-approved decision', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('LISTED'),
      );
      const result = await service.findOneForView('artwork-1');
      expect(result.hasApprovedOffer).toBe(false);
      expect(result).not.toHaveProperty('offers');
    });

    it('reports hasApprovedOffer: true once an offer has an artist-approved decision', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce({
        ...artworkWithStatus('LISTED'),
        offers: [{ id: 'offer-1' }],
      });
      const result = await service.findOneForView('artwork-1');
      expect(result.hasApprovedOffer).toBe(true);
    });

    it('404s a DRAFT artwork even though it exists (no owner-bypass on the public route)', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('DRAFT'),
      );
      await expect(service.findOneForView('artwork-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('404s a nonexistent artwork', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(null);
      await expect(service.findOneForView('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  it('findOneForView still shows a SOLD artwork, with the exhibition it hangs in', async () => {
    prisma.artwork.findUnique.mockResolvedValueOnce({
      ...artworkWithStatus('SOLD'),
      exhibitionLinks: [{ exhibition: { id: 'ex-1', title: 'Show' } }],
    });
    const result = await service.findOneForView('artwork-1');
    expect(result.exhibition).toEqual({ id: 'ex-1', title: 'Show' });
    expect(result).not.toHaveProperty('exhibitionLinks');
  });

  it('findCatalog puts sold works after the ones for sale', async () => {
    const row = (id: string) => ({
      id,
      currency: 'TRY',
      exhibitionLinks: [],
    });
    prisma.artwork.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    prisma.artwork.findMany
      .mockResolvedValueOnce([row('for-sale')])
      .mockResolvedValueOnce([row('sold')]);
    const result = await service.findCatalog({
      page: 1,
      pageSize: 20,
      sort: 'newest',
    });
    expect(result.total).toBe(2);
    expect(result.items).toEqual([
      expect.objectContaining({ id: 'for-sale', hasApprovedOffer: false }),
      expect.objectContaining({ id: 'sold', hasApprovedOffer: true }),
    ]);
  });

  it('findCatalog orders prices across currencies and tells the TRY price', async () => {
    const tl = { id: 'tl', currency: 'TRY', priceAmount: 5000n };
    const euro = { id: 'euro', currency: 'EUR', priceAmount: 100n }; // 6000 TRY
    const cheap = { id: 'cheap', currency: 'TRY', priceAmount: 10n };
    const full = [tl, euro, cheap].map((a) => ({ ...a, exhibitionLinks: [] }));
    prisma.artwork.count.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    prisma.artwork.findMany
      .mockResolvedValueOnce([tl, euro, cheap])
      .mockResolvedValueOnce(full);
    const { items } = await service.findCatalog({
      page: 1,
      pageSize: 20,
      sort: 'priceDesc',
    });
    expect(items.map((i) => [i.id, i.approxTryAmount])).toEqual([
      ['euro', 6000],
      ['tl', null],
      ['cheap', null],
    ]);
  });

  describe('ownership enforcement (update/setStatus/archive)', () => {
    it('update rejects a non-owner with 403', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('DRAFT'),
      );
      await expect(
        service.update('artwork-1', otherUserId, {}),
      ).rejects.toThrow(ForbiddenException);
    });

    it('update 404s when the artwork does not exist', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(null);
      await expect(service.update('missing', ownerUserId, {})).rejects.toThrow(
        NotFoundException,
      );
    });

    it('setStatus allows the owner to move DRAFT -> LISTED', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('DRAFT'),
      );
      await service.setStatus('artwork-1', ownerUserId, 'LISTED');
      expect(prisma.artwork.update).toHaveBeenCalledWith({
        where: { id: 'artwork-1' },
        data: { status: 'LISTED' },
      });
    });

    it('setStatus refuses to move a SOLD artwork back to LISTED', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('SOLD'),
      );
      await expect(
        service.setStatus('artwork-1', ownerUserId, 'LISTED'),
      ).rejects.toThrow(ConflictException);
    });

    it('archive sets status to ARCHIVED regardless of current status', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('LISTED'),
      );
      await service.archive('artwork-1', ownerUserId);
      expect(prisma.artwork.update).toHaveBeenCalledWith({
        where: { id: 'artwork-1' },
        data: { status: 'ARCHIVED' },
      });
    });

    it('archive rejects a non-owner', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('LISTED'),
      );
      await expect(service.archive('artwork-1', otherUserId)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('archive rejects an artwork that is placed in an exhibition', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('IN_EXHIBITION'),
      );
      prisma.exhibitionArtwork.findFirst.mockResolvedValueOnce({
        id: 'link-1',
        exhibitionId: 'exhibition-1',
        artworkId: 'artwork-1',
      });
      await expect(service.archive('artwork-1', ownerUserId)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.artwork.update).not.toHaveBeenCalled();
    });

    it('unarchive moves an ARCHIVED artwork back to LISTED', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('ARCHIVED'),
      );
      await service.unarchive('artwork-1', ownerUserId);
      expect(prisma.artwork.update).toHaveBeenCalledWith({
        where: { id: 'artwork-1' },
        data: { status: 'LISTED' },
      });
    });

    it('unarchive rejects an artwork that is not ARCHIVED', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('LISTED'),
      );
      await expect(service.unarchive('artwork-1', ownerUserId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('unarchive rejects a non-owner', async () => {
      prisma.artwork.findUnique.mockResolvedValueOnce(
        artworkWithStatus('ARCHIVED'),
      );
      await expect(service.unarchive('artwork-1', otherUserId)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('uploadImage', () => {
    const file = {
      mimetype: 'image/png',
      buffer: Buffer.from('x'),
    } as Express.Multer.File;

    it('slugifies the caller-owned User.name (Turkish chars) into the R2 folder', async () => {
      await service.uploadImage(ownerUserId, file);

      expect(r2.uploadBuffer).toHaveBeenCalledWith(
        compressed.buffer,
        'image/webp',
        '.webp',
        'artworks/mustafa-akagunduz',
      );
    });

    it('falls back to the artist profile displayName when User.name is unset', async () => {
      prisma.user.findUniqueOrThrow.mockResolvedValueOnce({
        id: ownerUserId,
        name: null,
      });

      await service.uploadImage(ownerUserId, file);

      expect(r2.uploadBuffer).toHaveBeenCalledWith(
        compressed.buffer,
        'image/webp',
        '.webp',
        'artworks/owner-artist',
      );
    });

    it('returns the proxied file URL built from the R2 key', async () => {
      await expect(service.uploadImage(ownerUserId, file)).resolves.toEqual({
        url: 'https://api.test/files?key=VEA/development/artworks/mustafa-akagunduz/abc.webp',
      });
    });

    it('rejects a user with no artist profile yet', async () => {
      artistProfiles.getOwnOrThrow.mockRejectedValueOnce(
        new NotFoundException('No artist profile for this user yet'),
      );

      await expect(service.uploadImage(otherUserId, file)).rejects.toThrow(
        NotFoundException,
      );
      // No CPU spent compressing (and nothing stored) for a non-artist.
      expect(images.compressToWebp).not.toHaveBeenCalled();
      expect(r2.uploadBuffer).not.toHaveBeenCalled();
    });

    it('compresses the uploaded bytes and never stores the original', async () => {
      await service.uploadImage(ownerUserId, file);

      expect(images.compressToWebp).toHaveBeenCalledWith(file.buffer);
      const [storedBody] = r2.uploadBuffer.mock.calls[0];
      expect(storedBody).toBe(compressed.buffer);
    });

    it('stores nothing when the image cannot be processed', async () => {
      images.compressToWebp.mockRejectedValueOnce(
        new BadRequestException('Görsel işlenemedi'),
      );

      await expect(service.uploadImage(ownerUserId, file)).rejects.toThrow(
        BadRequestException,
      );
      expect(r2.uploadBuffer).not.toHaveBeenCalled();
    });
  });
});
