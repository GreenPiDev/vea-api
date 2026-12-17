import { IsEnum, IsOptional } from 'class-validator';
import { ArtworkStatus } from '@prisma/client';
import { PagedQueryDto } from '../../common/pagination/paged-query.dto';

/** search: artwork title, credited artist name, technique. */
export class MyArtworksQueryDto extends PagedQueryDto {
  @IsOptional()
  @IsEnum(ArtworkStatus)
  status?: ArtworkStatus;
}
