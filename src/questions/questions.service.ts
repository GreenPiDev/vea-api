import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ArtworkStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NOTIFICATION_TYPES } from '../notifications/notification-types';
import { OrganizationsService } from '../organizations/organizations.service';
import { MailService } from '../mail/mail.service';
import { containsSearch, paginate } from '../common/pagination/paginate';
import type { PagedQueryDto } from '../common/pagination/paged-query.dto';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import type { QuestionsQueryDto, QuestionState } from './dto/questions.dto';

// Works a visitor can open; a sold one keeps its answers but takes no new questions.
const VISIBLE_STATUSES: ArtworkStatus[] = ['LISTED', 'IN_EXHIBITION', 'SOLD'];
const ASKABLE_STATUSES: ArtworkStatus[] = ['LISTED', 'IN_EXHIBITION'];

export const MAX_WAITING_PER_ARTWORK = 3;
export const MAX_QUESTIONS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60_000;

const LIST_SELECT = {
  id: true,
  question: true,
  answer: true,
  answeredAt: true,
  hiddenAt: true,
  createdAt: true,
  artwork: {
    select: { id: true, title: true, imageUrl: true, artistDisplayName: true },
  },
} satisfies Prisma.ArtworkQuestionSelect;

type ListRow = Prisma.ArtworkQuestionGetPayload<{ select: typeof LIST_SELECT }>;

function toListItem({ hiddenAt, artwork, ...row }: ListRow) {
  const { artistDisplayName, ...rest } = artwork;
  return {
    ...row,
    hidden: hiddenAt !== null,
    artwork: { ...rest, artistName: artistDisplayName },
  };
}

function stateWhere(state?: QuestionState): Prisma.ArtworkQuestionWhereInput {
  if (!state) return {};
  return { answeredAt: state === 'waiting' ? null : { not: null } };
}

function searchWhere(search?: string): Prisma.ArtworkQuestionWhereInput {
  return containsSearch<Prisma.ArtworkQuestionWhereInput>(search, (c) => [
    { question: c },
    { answer: c },
    { artwork: { title: c } },
  ]);
}

/**
 * Questions about an artwork. Asked by anyone signed in, answered by the
 * work's artist or an admin of their gallery; from then on shown to every
 * visitor, without saying who asked.
 */
@Injectable()
export class QuestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly organizations: OrganizationsService,
    private readonly mail: MailService,
  ) {}

  listPublic(artworkId: string, query: PagedQueryDto) {
    const where: Prisma.ArtworkQuestionWhereInput = {
      artworkId,
      artwork: { status: { in: VISIBLE_STATUSES } },
      answeredAt: { not: null },
      hiddenAt: null,
    };
    return paginate(query, (page) =>
      this.prisma.$transaction([
        this.prisma.artworkQuestion.findMany({
          where,
          ...page,
          orderBy: [{ answeredAt: 'desc' }, { id: 'desc' }],
          select: { id: true, question: true, answer: true, answeredAt: true },
        }),
        this.prisma.artworkQuestion.count({ where }),
      ]),
    );
  }

  async ask(askerId: string, artworkId: string, question: string) {
    const artwork = await this.prisma.artwork.findUnique({
      where: { id: artworkId },
      select: {
        title: true,
        status: true,
        artistProfile: {
          select: {
            userId: true,
            user: { select: { email: true, organizationId: true } },
          },
        },
      },
    });
    if (!artwork || !ASKABLE_STATUSES.includes(artwork.status)) {
      throw new NotFoundException('Artwork not found');
    }
    const artist = artwork.artistProfile;
    if (artist.userId === askerId) {
      throw new ForbiddenException('You cannot ask about your own artwork');
    }
    await this.assertWithinLimits(askerId, artworkId);

    const created = await this.prisma.artworkQuestion.create({
      data: { artworkId, askerId, question },
      select: { id: true, createdAt: true },
    });

    const admins = await this.organizations.getOrgAdminUserIds(
      artist.user.organizationId,
    );
    await this.notifications.createForMany(
      [artist.userId, ...admins.filter((id) => id !== askerId)],
      NOTIFICATION_TYPES.QuestionAsked,
      { questionId: created.id, artworkId, artworkTitle: artwork.title },
    );
    this.mail.sendQuestionAsked(artist.user.email, artwork.title, question);
    return created;
  }

  listMine(askerId: string, query: QuestionsQueryDto) {
    return this.page({ askerId }, query, LIST_SELECT, toListItem);
  }

  /** The asker's name is for the gallery only; the artist just gets the question. */
  listReceived(user: JwtPayload, query: QuestionsQueryDto) {
    const where = this.answerableBy(user);
    if (user.role !== UserRole.GALLERY_ADMIN) {
      return this.page(where, query, LIST_SELECT, toListItem);
    }
    const select = {
      ...LIST_SELECT,
      asker: { select: { name: true, email: true } },
    } satisfies Prisma.ArtworkQuestionSelect;
    return this.page(
      where,
      query,
      select,
      ({
        asker,
        ...row
      }: Prisma.ArtworkQuestionGetPayload<{ select: typeof select }>) => ({
        ...toListItem(row),
        asker,
      }),
    );
  }

  async answer(id: string, user: JwtPayload, answer: string) {
    const found = await this.prisma.artworkQuestion.findFirst({
      where: { id, ...this.answerableBy(user) },
      select: {
        question: true,
        artworkId: true,
        askerId: true,
        asker: { select: { email: true } },
        artwork: { select: { title: true } },
      },
    });
    if (!found) throw new NotFoundException('Question not found');

    // Two people answering at once: one is "first" (and notifies), the other
    // is a correction.
    const { count: first } = await this.prisma.artworkQuestion.updateMany({
      where: { id, answeredAt: null },
      data: { answer, answeredById: user.sub, answeredAt: new Date() },
    });
    if (first === 0) {
      // updateMany: the asker may have withdrawn it meanwhile — not a 500.
      const { count } = await this.prisma.artworkQuestion.updateMany({
        where: { id },
        data: { answer, answeredById: user.sub },
      });
      if (count === 0) throw new NotFoundException('Question not found');
      return { id, answer };
    }

    const { title } = found.artwork;
    await this.notifications.create(
      found.askerId,
      NOTIFICATION_TYPES.QuestionAnswered,
      { questionId: id, artworkId: found.artworkId, artworkTitle: title },
    );
    this.mail.sendQuestionAnswered(
      found.asker.email,
      title,
      found.question,
      answer,
    );
    return { id, answer };
  }

  async setHidden(id: string, user: JwtPayload, hidden: boolean) {
    const { count } = await this.prisma.artworkQuestion.updateMany({
      where: { id, ...this.answerableBy(user) },
      data: { hiddenAt: hidden ? new Date() : null },
    });
    if (count === 0) throw new NotFoundException('Question not found');
    return { id, hidden };
  }

  async withdraw(id: string, askerId: string): Promise<void> {
    const { count } = await this.prisma.artworkQuestion.deleteMany({
      where: { id, askerId, answeredAt: null },
    });
    if (count === 0) throw new NotFoundException('Question not found');
  }

  /** Questions this artist / gallery admin is responsible for. */
  private answerableBy(user: JwtPayload): Prisma.ArtworkQuestionWhereInput {
    if (user.role === UserRole.GALLERY_ADMIN) {
      if (!user.organizationId) {
        throw new ForbiddenException(
          'This admin is not assigned to an organization',
        );
      }
      return {
        artwork: {
          artistProfile: { user: { organizationId: user.organizationId } },
        },
      };
    }
    return { artwork: { artistProfile: { userId: user.sub } } };
  }

  private async assertWithinLimits(askerId: string, artworkId: string) {
    const [waiting, today] = await this.prisma.$transaction([
      this.prisma.artworkQuestion.count({
        where: { askerId, artworkId, answeredAt: null },
      }),
      this.prisma.artworkQuestion.count({
        where: { askerId, createdAt: { gt: new Date(Date.now() - DAY_MS) } },
      }),
    ]);
    if (waiting >= MAX_WAITING_PER_ARTWORK || today >= MAX_QUESTIONS_PER_DAY) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Too many questions',
          code: 'QUESTION_LIMIT',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private page<S extends Prisma.ArtworkQuestionSelect, T>(
    scope: Prisma.ArtworkQuestionWhereInput,
    query: QuestionsQueryDto,
    select: S,
    map: (row: Prisma.ArtworkQuestionGetPayload<{ select: S }>) => T,
  ) {
    const where: Prisma.ArtworkQuestionWhereInput = {
      AND: [scope, stateWhere(query.state), searchWhere(query.search)],
    };
    return paginate<T>(query, async (page) => {
      const [rows, total] = await this.prisma.$transaction([
        this.prisma.artworkQuestion.findMany({
          where,
          ...page,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select,
        }),
        this.prisma.artworkQuestion.count({ where }),
      ]);
      return [
        (rows as Prisma.ArtworkQuestionGetPayload<{ select: S }>[]).map(map),
        total,
      ];
    });
  }
}
