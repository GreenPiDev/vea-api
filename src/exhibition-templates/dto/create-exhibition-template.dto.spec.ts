import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateExhibitionTemplateDto } from './create-exhibition-template.dto';

const base = {
  name: 'Rönesans',
  wallHeight: 6,
  wallColor: '#efe4cf',
  floorColor: '#8a6a45',
  ceilingColor: '#f7f0e0',
};

describe('CreateExhibitionTemplateDto roomShape.furniture', () => {
  it('accepts a rectangle roomShape with valid furniture placements', async () => {
    const dto = plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: {
        kind: 'rectangle',
        width: 14,
        depth: 10,
        furniture: [
          { furnitureId: 'antique-canape', x: 0, z: 0, rotationY: 1.5708 },
        ],
      },
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it('accepts a custom roomShape with valid furniture placements', async () => {
    const dto = plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: {
        kind: 'custom',
        cells: [{ x: 0, z: 0 }],
        spawn: { x: 0, z: 0, yaw: 0 },
        furniture: [
          { furnitureId: 'antique-canape', x: 0.5, z: 0.5, rotationY: 0 },
        ],
      },
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it('accepts a roomShape with no furniture at all (field omitted)', async () => {
    const dto = plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: { kind: 'rectangle', width: 14, depth: 10 },
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it('rejects a furniture placement missing furnitureId', async () => {
    const dto = plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: {
        kind: 'rectangle',
        width: 14,
        depth: 10,
        furniture: [{ x: 0, z: 0, rotationY: 0 }],
      },
    });

    const errors = await validate(dto);

    expect(errors.some((e) => e.property === 'roomShape')).toBe(true);
  });

  it('rejects more furniture placements than MAX_FURNITURE_PER_ROOM', async () => {
    const furniture = Array.from({ length: 21 }, (_, i) => ({
      furnitureId: 'antique-canape',
      x: i,
      z: 0,
      rotationY: 0,
    }));
    const dto = plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: { kind: 'rectangle', width: 14, depth: 10, furniture },
    });

    const errors = await validate(dto);

    expect(errors.some((e) => e.property === 'roomShape')).toBe(true);
  });
});

describe('CreateExhibitionTemplateDto roomShape windows + outdoor', () => {
  const windows = [
    {
      id: 'n0',
      wallId: 'north',
      alongFraction: 0.5,
      width: 4.5,
      height: 4.2,
      sillHeight: 0,
      styleId: 'panorama',
    },
  ];

  it.each(['rectangle', 'custom'] as const)(
    'accepts windows and an outdoor view on a %s room shape',
    async (kind) => {
      const shape =
        kind === 'rectangle'
          ? { kind, width: 14, depth: 10 }
          : { kind, cells: [{ x: 0, z: 0 }], spawn: { x: 0, z: 0, yaw: 0 } };
      const dto = plainToInstance(CreateExhibitionTemplateDto, {
        ...base,
        roomShape: { ...shape, windows, outdoor: { panoramaId: 'seaside' } },
      });

      const errors = await validate(dto, { whitelist: true });

      expect(errors).toHaveLength(0);
      expect((dto.roomShape as { windows?: unknown[] }).windows).toHaveLength(
        1,
      );
    },
  );

  it('rejects an outdoor view without a panoramaId', async () => {
    const dto = plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: {
        kind: 'rectangle',
        width: 14,
        depth: 10,
        outdoor: { rotationY: 1 },
      },
    });

    const errors = await validate(dto);

    expect(errors.some((e) => e.property === 'roomShape')).toBe(true);
  });
});

describe('CreateExhibitionTemplateDto roomShape.mezzanine', () => {
  const mezzanine = { wallId: 'north', depth: 4, top: 3.6, stairEnd: 'end' };

  it('accepts a rectangle room with a mezzanine and furniture on it', async () => {
    const dto = plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      wallHeight: 7,
      roomShape: {
        kind: 'rectangle',
        width: 16,
        depth: 12,
        mezzanine,
        furniture: [
          { furnitureId: 'bench', x: 0, z: -4, rotationY: 0, level: 1 },
        ],
      },
    });

    const errors = await validate(dto, { whitelist: true });

    expect(errors).toHaveLength(0);
    expect((dto.roomShape as { mezzanine?: unknown }).mezzanine).toEqual(
      mezzanine,
    );
  });

  it.each([
    ['an unknown wall', { wallId: 'up' }],
    ['a too shallow slab', { depth: 1 }],
    ['a too low slab', { top: 2 }],
    ['an unknown stair end', { stairEnd: 'middle' }],
  ])('rejects %s', async (_label, patch) => {
    const dto = plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: {
        kind: 'rectangle',
        width: 16,
        depth: 12,
        mezzanine: { ...mezzanine, ...patch },
      },
    });

    const errors = await validate(dto);

    expect(errors.some((e) => e.property === 'roomShape')).toBe(true);
  });

  it('rejects a furniture level other than 0/1', async () => {
    const dto = plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: {
        kind: 'rectangle',
        width: 16,
        depth: 12,
        furniture: [
          { furnitureId: 'bench', x: 0, z: 0, rotationY: 0, level: 2 },
        ],
      },
    });

    const errors = await validate(dto);

    expect(errors.some((e) => e.property === 'roomShape')).toBe(true);
  });
});

describe('CreateExhibitionTemplateDto roomShape.spawn (rectangle)', () => {
  const rect = (spawn: unknown) =>
    plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: { kind: 'rectangle', width: 24, depth: 20, spawn },
    });

  it('keeps an optional spawn point on a rectangle room', async () => {
    const dto = rect({ x: 8, z: 0, yaw: Math.PI / 2 });

    expect(await validate(dto)).toHaveLength(0);
    expect((dto.roomShape as { spawn?: unknown }).spawn).toEqual({
      x: 8,
      z: 0,
      yaw: Math.PI / 2,
    });
  });

  it('rejects a malformed spawn point', async () => {
    const errors = await validate(rect({ x: 'a', z: 0 }));

    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('CreateExhibitionTemplateDto premium room fields', () => {
  const premium = {
    skylight: {
      margin: 1.9,
      rise: 1.3,
      transition: 'cove',
      glass: 'frosted',
      lattice: 'grid',
      spacing: 1.5,
      color: '#8f857b',
    },
    artworkLighting: { type: 'track', color: 'black' },
    glassFront: { wallId: 'west', lean: 1.9, pier: true },
    partitions: [{ id: '1', x: 0, z: 0, axis: 'x', length: 2.6, height: 3 }],
    look: {
      wallTextureTint: '#776f6c',
      wallPanels: { width: 1.25 },
      canvas: { depth: 0.08, color: '#141414' },
    },
  };
  const room = (patch: Record<string, unknown> = {}) =>
    plainToInstance(CreateExhibitionTemplateDto, {
      ...base,
      roomShape: {
        kind: 'rectangle',
        width: 16,
        depth: 13,
        ...premium,
        ...patch,
      },
    });

  it('keeps every field of a full premium room', async () => {
    const dto = room();

    expect(
      await validate(dto, { whitelist: true, forbidNonWhitelisted: true }),
    ).toHaveLength(0);
    expect(JSON.parse(JSON.stringify(dto.roomShape))).toMatchObject(premium);
  });

  it.each([
    [
      'an unknown lattice',
      { skylight: { ...premium.skylight, lattice: 'dome' } },
    ],
    ['a vault too high', { skylight: { ...premium.skylight, rise: 9 } }],
    ['an unknown lighting type', { artworkLighting: { type: 'laser' } }],
    [
      'a partition id that would break wall ids',
      { partitions: [{ ...premium.partitions[0], id: 'a@b' }] },
    ],
    [
      'two partitions with one id',
      { partitions: [premium.partitions[0], premium.partitions[0]] },
    ],
    ['a glass front on no wall', { glassFront: { wallId: 'roof', lean: 1 } }],
    ['a canvas too deep', { look: { canvas: { depth: 1, color: '#000000' } } }],
    ['a colour that is not hex', { look: { wallTextureTint: 'red' } }],
  ])('rejects %s', async (_label, patch) => {
    expect((await validate(room(patch))).length).toBeGreaterThan(0);
  });
});
