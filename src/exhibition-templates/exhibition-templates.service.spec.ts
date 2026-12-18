import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ExhibitionTemplatesService } from './exhibition-templates.service';
import { PrismaService } from '../prisma/prisma.service';
import { FurnitureAssetsService } from '../furniture-assets/furniture-assets.service';

/** Shape of the Prisma call arguments these tests read back off the mocks. */
type PrismaCallArgs = {
  data: Record<string, unknown>;
  where: unknown;
  include: unknown;
};

describe('ExhibitionTemplatesService', () => {
  const ownerOrgId = 'org-owner';
  const otherOrgId = 'org-other';

  let prisma: {
    exhibitionTemplate: {
      create: jest.Mock<Promise<unknown>, [PrismaCallArgs]>;
      findMany: jest.Mock<Promise<unknown>, [PrismaCallArgs]>;
      findUnique: jest.Mock<Promise<unknown>, [PrismaCallArgs]>;
      update: jest.Mock<Promise<unknown>, [PrismaCallArgs]>;
    };
  };
  let furnitureAssets: {
    findByOrganization: jest.Mock<Promise<{ id: string }[]>, [string | null]>;
  };
  let service: ExhibitionTemplatesService;

  const template = (overrides: Record<string, unknown> = {}) => ({
    id: 'template-1',
    organizationId: ownerOrgId,
    name: 'Rönesans',
    subtitle: null,
    roomShape: { kind: 'rectangle', width: 14, depth: 10 },
    wallHeight: 6,
    wallColor: '#efe4cf',
    floorColor: '#8a6a45',
    ceilingColor: '#f7f0e0',
    floorTextureId: null,
    wallTextureId: null,
    ceilingTextureId: null,
    _count: { exhibitions: 0 },
    ...overrides,
  });

  beforeEach(() => {
    prisma = {
      exhibitionTemplate: {
        create: jest
          .fn<Promise<unknown>, [PrismaCallArgs]>()
          .mockResolvedValue({}),
        findMany: jest
          .fn<Promise<unknown>, [PrismaCallArgs]>()
          .mockResolvedValue([]),
        findUnique: jest.fn<Promise<unknown>, [PrismaCallArgs]>(),
        update: jest
          .fn<Promise<unknown>, [PrismaCallArgs]>()
          .mockResolvedValue({}),
      },
    };
    furnitureAssets = {
      findByOrganization: jest
        .fn<Promise<{ id: string }[]>, [string | null]>()
        .mockResolvedValue([]),
    };
    service = new ExhibitionTemplatesService(
      prisma as unknown as PrismaService,
      furnitureAssets as unknown as FurnitureAssetsService,
    );
  });

  describe('create', () => {
    it('rejects an admin with no organizationId', async () => {
      await expect(
        service.create(null, {
          name: 'x',
          roomShape: { kind: 'rectangle', width: 10, depth: 10 },
          wallHeight: 6,
          wallColor: '#111111',
          floorColor: '#222222',
          ceilingColor: '#333333',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects a furniture placement referencing an asset not visible to this organization', async () => {
      furnitureAssets.findByOrganization.mockResolvedValue([
        { id: 'visible-asset' },
      ]);
      await expect(
        service.create(ownerOrgId, {
          name: 'x',
          roomShape: {
            kind: 'rectangle',
            width: 10,
            depth: 10,
            furniture: [
              { furnitureId: 'someone-elses-asset', x: 0, z: 0, rotationY: 0 },
            ],
          },
          wallHeight: 6,
          wallColor: '#111111',
          floorColor: '#222222',
          ceilingColor: '#333333',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.exhibitionTemplate.create).not.toHaveBeenCalled();
    });

    it('accepts a furniture placement referencing a visible asset', async () => {
      furnitureAssets.findByOrganization.mockResolvedValue([
        { id: 'visible-asset' },
      ]);
      await service.create(ownerOrgId, {
        name: 'x',
        roomShape: {
          kind: 'rectangle',
          width: 10,
          depth: 10,
          furniture: [
            { furnitureId: 'visible-asset', x: 0, z: 0, rotationY: 0 },
          ],
        },
        wallHeight: 6,
        wallColor: '#111111',
        floorColor: '#222222',
        ceilingColor: '#333333',
      });
      expect(prisma.exhibitionTemplate.create).toHaveBeenCalled();
    });

    it('accepts furniture the frontend makes in code without an asset row, but nothing that only looks like it', async () => {
      const create = (furnitureId: string) =>
        service.create(ownerOrgId, {
          name: 'x',
          roomShape: {
            kind: 'rectangle',
            width: 14,
            depth: 10,
            furniture: [{ furnitureId, x: 0, z: 0, rotationY: 0 }],
          },
          wallHeight: 4,
          wallColor: '#ffffff',
          floorColor: '#ffffff',
          ceilingColor: '#ffffff',
        });
      await create('builtin:platform?w=3.8&d=2.6');
      expect(prisma.exhibitionTemplate.create).toHaveBeenCalledTimes(1);
      await expect(create('builtin:throne?w=1&d=1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('derives and stores the full theme from the 3 picked colors, and stores roomShape as-is', async () => {
      const roomShape = { kind: 'rectangle' as const, width: 14, depth: 10 };
      await service.create(ownerOrgId, {
        name: 'Rönesans',
        roomShape,
        wallHeight: 6,
        wallColor: '#efe4cf',
        floorColor: '#8a6a45',
        ceilingColor: '#f7f0e0',
      });
      const data = prisma.exhibitionTemplate.create.mock.calls[0][0].data;
      expect(data.organizationId).toBe(ownerOrgId);
      expect(data.roomShape).toEqual(roomShape);
      expect(data.theme).toMatchObject({
        wallColor: '#efe4cf',
        floorColor: '#8a6a45',
        ceilingColor: '#f7f0e0',
        fogColor: '#8a6a45',
        backgroundColor: '#efe4cf',
      });
    });

    it('accepts a custom (grid-drawn) room shape unchanged', async () => {
      const roomShape = {
        kind: 'custom' as const,
        cells: [
          { x: 0, z: 0 },
          { x: 1, z: 0 },
        ],
        spawn: { x: 0, z: 0, yaw: 0 },
      };
      await service.create(ownerOrgId, {
        name: 'Özel',
        roomShape,
        wallHeight: 6,
        wallColor: '#efe4cf',
        floorColor: '#8a6a45',
        ceilingColor: '#f7f0e0',
      });
      const data = prisma.exhibitionTemplate.create.mock.calls[0][0].data;
      expect(data.roomShape).toEqual(roomShape);
    });
  });

  describe('findOwn', () => {
    it('returns an empty list for an admin with no organizationId, without querying the DB', async () => {
      const result = await service.findOwn(null);
      expect(result).toEqual([]);
      expect(prisma.exhibitionTemplate.findMany).not.toHaveBeenCalled();
    });

    it('scopes to organizationId and includes the exhibitions usage count', async () => {
      await service.findOwn(ownerOrgId);
      const args = prisma.exhibitionTemplate.findMany.mock.calls[0][0];
      expect(args.where).toEqual({ organizationId: ownerOrgId });
      expect(args.include).toEqual({
        _count: { select: { exhibitions: { where: { deletedAt: null } } } },
      });
    });
  });

  describe('ownership', () => {
    it('findOneOwn throws NotFoundException for a missing template', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(null);
      await expect(
        service.findOneOwn('missing', ownerOrgId),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('findOneOwn throws ForbiddenException for a template owned by another organization', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(template());
      await expect(
        service.findOneOwn('template-1', otherOrgId),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('update re-derives theme from merged colors when only one color changes', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(template());
      await service.update('template-1', ownerOrgId, { wallColor: '#000000' });
      const data = prisma.exhibitionTemplate.update.mock.calls[0][0].data;
      expect(data.wallColor).toBe('#000000');
      expect(data.floorColor).toBe('#8a6a45');
      expect(data.theme).toMatchObject({
        wallColor: '#000000',
        floorColor: '#8a6a45',
        backgroundColor: '#000000',
      });
    });

    it('rejects a room shape change once the template is used by an exhibition', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({ _count: { exhibitions: 1 } }),
      );
      await expect(
        service.update('template-1', ownerOrgId, {
          roomShape: { kind: 'rectangle', width: 10, depth: 8 },
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.exhibitionTemplate.update).not.toHaveBeenCalled();
    });

    it('rejects shrinking a used rectangle template, even when the other side grows', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({ _count: { exhibitions: 1 } }),
      );
      for (const [width, depth] of [
        [13.5, 10],
        [14, 9],
        [20, 9.5],
      ]) {
        await expect(
          service.update('template-1', ownerOrgId, {
            roomShape: { kind: 'rectangle', width, depth },
          }),
        ).rejects.toBeInstanceOf(ConflictException);
      }
      expect(prisma.exhibitionTemplate.update).not.toHaveBeenCalled();
    });

    it('allows growing a used rectangle template (wall ids are size-independent)', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({ _count: { exhibitions: 1 } }),
      );
      const roomShape = { kind: 'rectangle' as const, width: 18, depth: 10 };
      await service.update('template-1', ownerOrgId, { roomShape });
      const data = prisma.exhibitionTemplate.update.mock.calls[0][0].data;
      expect(data.roomShape).toEqual(roomShape);
    });

    it('rejects changing a used rectangle template into a custom footprint', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({ _count: { exhibitions: 1 } }),
      );
      await expect(
        service.update('template-1', ownerOrgId, {
          roomShape: {
            kind: 'custom',
            cells: [{ x: 0, z: 0 }],
            spawn: { x: 0, z: 0, yaw: 0 },
          },
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('treats adding or changing a mezzanine as a shape change once the template is used', async () => {
      const mezzanine = {
        wallId: 'north' as const,
        depth: 4,
        top: 3.6,
        stairEnd: 'end' as const,
      };
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({ _count: { exhibitions: 1 } }),
      );
      await expect(
        service.update('template-1', ownerOrgId, {
          roomShape: { kind: 'rectangle', width: 14, depth: 10, mezzanine },
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      // Echoing the stored mezzanine unchanged (the form does, shape-locked) is fine.
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({
          _count: { exhibitions: 1 },
          roomShape: { kind: 'rectangle', width: 14, depth: 10, mezzanine },
        }),
      );
      await service.update('template-1', ownerOrgId, {
        roomShape: {
          kind: 'rectangle',
          width: 14,
          depth: 10,
          mezzanine: { ...mezzanine },
        },
      });
      expect(prisma.exhibitionTemplate.update).toHaveBeenCalled();
    });

    describe('free-standing walls on a used template', () => {
      const wall = {
        id: '1',
        x: 0,
        z: 0,
        axis: 'x' as const,
        length: 2.6,
        height: 3,
      };
      const shape = (partitions?: unknown[]) => ({
        kind: 'rectangle' as const,
        width: 14,
        depth: 10,
        ...(partitions ? { partitions } : {}),
      });
      const save = (partitions?: unknown[]) => {
        prisma.exhibitionTemplate.findUnique.mockResolvedValue(
          template({ roomShape: shape([wall]), _count: { exhibitions: 1 } }),
        );
        return service.update('template-1', ownerOrgId, {
          roomShape: shape(partitions) as never,
        });
      };

      it.each([
        ['removing one', undefined],
        ['shortening one', [{ ...wall, length: 2 }]],
        ['lowering one', [{ ...wall, height: 2.5 }]],
      ])('rejects %s', async (_label, partitions) => {
        await expect(save(partitions)).rejects.toBeInstanceOf(
          ConflictException,
        );
      });

      it.each([
        ['moving and turning one', [{ ...wall, x: 2, axis: 'z' }]],
        ['enlarging one', [{ ...wall, length: 3, height: 3.2 }]],
        ['adding another', [wall, { ...wall, id: '2', z: 3 }]],
      ])('allows %s', async (_label, partitions) => {
        await save(partitions);
        expect(prisma.exhibitionTemplate.update).toHaveBeenCalled();
      });
    });

    it('a used template can reshape or drop its glass front, not put one on another wall', async () => {
      const front = { wallId: 'west', lean: 1.9 };
      const save = (stored: unknown, next: unknown) => {
        const shape = (glassFront: unknown) => ({
          kind: 'rectangle',
          width: 14,
          depth: 10,
          ...(glassFront ? { glassFront } : {}),
        });
        prisma.exhibitionTemplate.findUnique.mockResolvedValue(
          template({ roomShape: shape(stored), _count: { exhibitions: 1 } }),
        );
        return service.update('template-1', ownerOrgId, {
          roomShape: shape(next) as never,
        });
      };
      await save(front, { wallId: 'west', lean: 1 });
      await save(front, undefined);
      await expect(save(undefined, front)).rejects.toBeInstanceOf(
        ConflictException,
      );
      await expect(
        save(front, { wallId: 'east', lean: 1.9 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('still allows color/wallHeight changes once the template is used by an exhibition', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({ _count: { exhibitions: 1 } }),
      );
      await service.update('template-1', ownerOrgId, {
        wallHeight: 8,
        wallColor: '#123456',
      });
      const data = prisma.exhibitionTemplate.update.mock.calls[0][0].data;
      expect(data.wallHeight).toBe(8);
      expect(data.wallColor).toBe('#123456');
    });

    it('allows a room shape change when the template is unused', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({ _count: { exhibitions: 0 } }),
      );
      const roomShape = { kind: 'rectangle' as const, width: 20, depth: 20 };
      await service.update('template-1', ownerOrgId, { roomShape });
      const data = prisma.exhibitionTemplate.update.mock.calls[0][0].data;
      expect(data.roomShape).toEqual(roomShape);
    });

    it('clears a previously-set texture when the form submits textureIds with it switched back to undefined (color mode)', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({
          wallTextureId: 'wood',
          floorTextureId: 'marble',
          ceilingTextureId: 'plaster',
        }),
      );
      // Mirrors what ExhibitionTemplateForm.tsx actually sends over the
      // wire: textureIds is always present as a whole object, but a surface
      // switched back to color mode has its key come through as undefined
      // (JSON.stringify drops it, so on the wire it's simply absent).
      await service.update('template-1', ownerOrgId, {
        wallColor: '#123456',
        textureIds: { wall: undefined, floor: 'marble', ceiling: undefined },
      });
      const data = prisma.exhibitionTemplate.update.mock.calls[0][0].data;
      expect(data.wallTextureId).toBeNull();
      expect(data.floorTextureId).toBe('marble');
      expect(data.ceilingTextureId).toBeNull();
      expect(data.theme).toMatchObject({
        wallTextureId: undefined,
        floorTextureId: 'marble',
        ceilingTextureId: undefined,
      });
    });

    it('keeps existing textures untouched when textureIds is omitted entirely (direct API call, not the form)', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({
          wallTextureId: 'wood',
          floorTextureId: 'marble',
          ceilingTextureId: 'plaster',
        }),
      );
      await service.update('template-1', ownerOrgId, { wallColor: '#123456' });
      const data = prisma.exhibitionTemplate.update.mock.calls[0][0].data;
      expect(data.wallTextureId).toBe('wood');
      expect(data.floorTextureId).toBe('marble');
      expect(data.ceilingTextureId).toBe('plaster');
    });
  });

  describe('duplicate', () => {
    it('rejects duplicating a template owned by another organization', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(template());
      await expect(
        service.duplicate('template-1', otherOrgId),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.exhibitionTemplate.create).not.toHaveBeenCalled();
    });

    it('clones a used (shape-locked) template as a fresh, unused row with a suffixed name', async () => {
      prisma.exhibitionTemplate.findUnique.mockResolvedValue(
        template({
          _count: { exhibitions: 3 },
          wallTextureId: 'wood',
          theme: { wallColor: '#efe4cf' },
        }),
      );
      await service.duplicate('template-1', ownerOrgId);
      const data = prisma.exhibitionTemplate.create.mock.calls[0][0].data;
      expect(data.organizationId).toBe(ownerOrgId);
      expect(data.name).toBe('Rönesans (Kopya)');
      expect(data.roomShape).toEqual({
        kind: 'rectangle',
        width: 14,
        depth: 10,
      });
      expect(data.wallTextureId).toBe('wood');
      expect(data.theme).toEqual({ wallColor: '#efe4cf' });
      // The clone itself carries no _count — it's a plain create() call, so
      // the new row starts with 0 exhibitions and an unlocked room shape.
      expect(data._count).toBeUndefined();
    });
  });
});
