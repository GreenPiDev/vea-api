import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { FavoritesService } from './favorites.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';

@Controller()
@UseGuards(JwtAuthGuard)
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Post('artworks/:artworkId/favorite')
  @HttpCode(200)
  add(@CurrentUser() user: JwtPayload, @Param('artworkId') artworkId: string) {
    return this.favorites.add(user.sub, user.role, artworkId);
  }

  @Delete('artworks/:artworkId/favorite')
  remove(
    @CurrentUser() user: JwtPayload,
    @Param('artworkId') artworkId: string,
  ) {
    return this.favorites.remove(user.sub, artworkId);
  }

  @Get('favorites/mine')
  listMine(@CurrentUser() user: JwtPayload) {
    return this.favorites.findMine(user.sub);
  }

  @Get('favorites/mine/ids')
  listMyIds(@CurrentUser() user: JwtPayload) {
    return this.favorites.findMineIds(user.sub);
  }
}
