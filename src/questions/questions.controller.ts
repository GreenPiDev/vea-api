import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import { QuestionsService } from './questions.service';
import {
  AnswerQuestionDto,
  AskQuestionDto,
  QuestionsQueryDto,
  QuestionVisibilityDto,
} from './dto/questions.dto';
import { PagedQueryDto } from '../common/pagination/paged-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';

// Same roles that can buy: everyone but SUPERADMIN.
const ASKER_ROLES = [UserRole.VISITOR, UserRole.SELLER, UserRole.GALLERY_ADMIN];

@Controller()
export class QuestionsController {
  constructor(private readonly questions: QuestionsService) {}

  /** Public: the answered questions on the artwork card. */
  @Get('artworks/:artworkId/questions')
  listPublic(
    @Param('artworkId') artworkId: string,
    @Query() query: PagedQueryDto,
  ) {
    return this.questions.listPublic(artworkId, query);
  }

  @Post('artworks/:artworkId/questions')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...ASKER_ROLES)
  ask(
    @CurrentUser() user: JwtPayload,
    @Param('artworkId') artworkId: string,
    @Body() dto: AskQuestionDto,
  ) {
    return this.questions.ask(user.sub, artworkId, dto.question);
  }

  @Get('questions/mine')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...ASKER_ROLES)
  listMine(@CurrentUser() user: JwtPayload, @Query() query: QuestionsQueryDto) {
    return this.questions.listMine(user.sub, query);
  }

  /** Artist: about their own works. Gallery admin: about all its artists' works. */
  @Get('questions/received')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SELLER, UserRole.GALLERY_ADMIN)
  listReceived(
    @CurrentUser() user: JwtPayload,
    @Query() query: QuestionsQueryDto,
  ) {
    return this.questions.listReceived(user, query);
  }

  /** Answer, or correct an earlier answer. */
  @Patch('questions/:id/answer')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SELLER, UserRole.GALLERY_ADMIN)
  answer(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AnswerQuestionDto,
  ) {
    return this.questions.answer(id, user, dto.answer);
  }

  /** Take a question off the artwork card, or put it back. */
  @Patch('questions/:id/visibility')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.GALLERY_ADMIN)
  setVisibility(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: QuestionVisibilityDto,
  ) {
    return this.questions.setHidden(id, user, dto.hidden);
  }

  /** The asker takes back a question nobody answered yet. */
  @Delete('questions/:id')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...ASKER_ROLES)
  withdraw(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.questions.withdraw(id, user.sub);
  }
}
