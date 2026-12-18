import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { HEX_COLOR } from '../../exhibitions/dto/scene-config.dto';

// The "premium room" fields of a rectangle roomShape (vea-frontend's
// sergi-premium-salonlar.md): raised ceiling with a skylight, track spots,
// free-standing walls, wall panels, deep canvases. All optional; mirrors
// vea-frontend's exhibitionTemplates.ts by hand. The frontend clamps the
// sizes into the room when it renders, so these bounds only keep stored data
// sane.

/** Mirrors vea-frontend's skylight.ts SkylightSpec. */
export class SkylightDto {
  /** Width of the low ceiling band along the walls (m). */
  @IsNumber()
  @Min(0.8)
  @Max(20)
  margin: number;

  /** How far the vault rises above the band (m). */
  @IsNumber()
  @Min(0.4)
  @Max(4)
  rise: number;

  @IsIn(['cove', 'well'])
  transition: 'cove' | 'well';

  @IsIn(['frosted', 'sky'])
  glass: 'frosted' | 'sky';

  @IsIn(['grid', 'triangle', 'louver'])
  lattice: 'grid' | 'triangle' | 'louver';

  @IsNumber()
  @Min(0.4)
  @Max(3)
  spacing: number;

  @Matches(HEX_COLOR)
  color: string;
}

/** What lights the artworks: a lamp on each, or spots on ceiling tracks. */
export class ArtworkLightingDto {
  @IsIn(['pictureLamp', 'track', 'pendantTrack'])
  type: 'pictureLamp' | 'track' | 'pendantTrack';

  @IsOptional()
  @IsIn(['black', 'white'])
  color?: 'black' | 'white';
}

/** vea-frontend's partitions.ts MAX_PARTITIONS. */
export const MAX_PARTITIONS_PER_ROOM = 8;

/**
 * A free-standing wall. Artworks hang on its faces as wallRunId
 * "partition:<id>@a" / "@b", so once the template is used it's part of the
 * shape lock (ExhibitionTemplatesService's lockedShapeViolated).
 */
export class PartitionDto {
  // Part of a wallRunId: letters and digits only, so it can't break its format.
  @IsString()
  @Matches(/^[A-Za-z0-9]+$/)
  @MaxLength(20)
  id: string;

  @IsNumber()
  @Min(-100)
  @Max(100)
  x: number;

  @IsNumber()
  @Min(-100)
  @Max(100)
  z: number;

  /** The direction it runs in. */
  @IsIn(['x', 'z'])
  axis: 'x' | 'z';

  @IsNumber()
  @Min(1)
  @Max(58)
  length: number;

  @IsNumber()
  @Min(1.8)
  @Max(20)
  height: number;

  @IsOptional()
  @Matches(HEX_COLOR)
  color?: string;
}

/**
 * One wall as a leaning glass facade with a terrace (vea-frontend's
 * glassFront.ts). Nothing hangs on it, so it can't be put on a wall of a
 * template in use (lockedShapeViolated).
 */
export class GlassFrontDto {
  @IsIn(['north', 'south', 'east', 'west'])
  wallId: 'north' | 'south' | 'east' | 'west';

  /** How far the glass leans out at the ceiling (m). */
  @IsNumber()
  @Min(0.4)
  @Max(3)
  lean: number;

  @IsOptional()
  @IsBoolean()
  pier?: boolean;
}

export class WallPanelsDto {
  @IsNumber()
  @Min(0.4)
  @Max(10)
  width: number;

  @IsOptional()
  @IsNumber()
  @Min(0.004)
  @Max(0.06)
  joint?: number;
}

/** How unframed artworks are stretched: depth (m) and the colour of their sides. */
export class CanvasDto {
  @IsNumber()
  @Min(0.02)
  @Max(0.12)
  depth: number;

  @Matches(HEX_COLOR)
  color: string;
}

/** Surface details on top of the template's colours and textures. */
export class RoomLookDto {
  /** Multiplies the wall texture's colour. */
  @IsOptional()
  @Matches(HEX_COLOR)
  wallTextureTint?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => WallPanelsDto)
  wallPanels?: WallPanelsDto;

  @IsOptional()
  @Matches(HEX_COLOR)
  baseboardColor?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => CanvasDto)
  canvas?: CanvasDto;
}

// Furniture vea-frontend makes in code (builtinFurniture.ts): no
// FurnitureAsset row behind it, available to every organization.
const BUILTIN_FURNITURE_ID =
  /^builtin:(platform|bench)\?w=\d{1,2}(\.\d{1,3})?&d=\d{1,2}(\.\d{1,3})?(&deck=(oak|walnut|marble|concrete))?$/;

export function isBuiltinFurnitureId(id: string): boolean {
  return BUILTIN_FURNITURE_ID.test(id);
}
