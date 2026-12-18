import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import type { MailService } from '../mail/mail.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { OrganizationsService } from '../organizations/organizations.service';
import type { PrismaService } from '../prisma/prisma.service';
import {
  MAX_QUESTIONS_PER_DAY,
  MAX_WAITING_PER_ARTWORK,
  QuestionsService,
} from './questions.service';

const query = { page: 1, pageSize: 20 };
const artist = { sub: 'artist', role: 'SELLER' } as JwtPayload;
const admin = {
  sub: 'admin',
  role: 'GALLERY_ADMIN',
  organizationId: 'org',
} as JwtPayload;

describe('QuestionsService', () => {
  const artworkQuestion = {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  };
  const artwork = { findUnique: jest.fn() };
  const notifications = { create: jest.fn(), createForMany: jest.fn() };
  const organizations = { getOrgAdminUserIds: jest.fn() };
  const mail = {
    sendQuestionAsked: jest.fn(),
    sendQuestionAnswered: jest.fn(),
  };
  let service: QuestionsService;

  const whereOf = (mock: jest.Mock): unknown =>
    (mock.mock.calls as [{ where: unknown }][])[0][0].where;

  beforeEach(() => {
    jest.resetAllMocks();
    artworkQuestion.count.mockResolvedValue(0);
    artworkQuestion.findMany.mockResolvedValue([]);
    artworkQuestion.create.mockResolvedValue({ id: 'q1' });
    organizations.getOrgAdminUserIds.mockResolvedValue(['admin', 'asker']);
    artwork.findUnique.mockResolvedValue({
      title: 'Sunset',
      status: 'IN_EXHIBITION',
      artistProfile: {
        userId: 'artist',
        user: { email: 'artist@x.com', organizationId: 'org' },
      },
    });
    service = new QuestionsService(
      {
        artworkQuestion,
        artwork,
        $transaction: (all: Promise<unknown>[]) => Promise.all(all),
      } as unknown as PrismaService,
      notifications as unknown as NotificationsService,
      organizations as unknown as OrganizationsService,
      mail as unknown as MailService,
    );
  });

  it('shows visitors only answered, not hidden questions, and never the asker', async () => {
    await service.listPublic('a1', query);
    expect(whereOf(artworkQuestion.findMany)).toMatchObject({
      artworkId: 'a1',
      answeredAt: { not: null },
      hiddenAt: null,
    });
    const [[args]] = artworkQuestion.findMany.mock.calls as [
      [{ select: object }],
    ];
    expect(Object.keys(args.select)).toEqual([
      'id',
      'question',
      'answer',
      'answeredAt',
    ]);
  });

  describe('ask', () => {
    it('tells the artist and the gallery, but not an admin who asked it', async () => {
      await service.ask('asker', 'a1', 'Çerçeve dahil mi?');
      expect(notifications.createForMany).toHaveBeenCalledWith(
        ['artist', 'admin'],
        'QUESTION_ASKED',
        { questionId: 'q1', artworkId: 'a1', artworkTitle: 'Sunset' },
      );
      expect(mail.sendQuestionAsked).toHaveBeenCalled();
    });

    it('refuses the artist asking about their own work', async () => {
      await expect(service.ask('artist', 'a1', 'Soru?')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it.each(['DRAFT', 'ARCHIVED', 'SOLD'])(
      'takes no questions on a %s work',
      async (status) => {
        artwork.findUnique.mockResolvedValue({ status });
        await expect(service.ask('asker', 'a1', 'Soru?')).rejects.toThrow(
          NotFoundException,
        );
      },
    );

    it.each([
      [MAX_WAITING_PER_ARTWORK, 0],
      [0, MAX_QUESTIONS_PER_DAY],
    ])('stops at the limits (%i waiting, %i today)', async (waiting, today) => {
      artworkQuestion.count
        .mockResolvedValueOnce(waiting)
        .mockResolvedValueOnce(today);
      await expect(service.ask('asker', 'a1', 'Soru?')).rejects.toMatchObject({
        status: 429,
      });
      expect(artworkQuestion.create).not.toHaveBeenCalled();
    });
  });

  describe('received', () => {
    it("limits an artist to their own works, without the asker's identity", async () => {
      await service.listReceived(artist, query);
      expect(whereOf(artworkQuestion.findMany)).toMatchObject({
        AND: [{ artwork: { artistProfile: { userId: 'artist' } } }, {}, {}],
      });
      const [[args]] = artworkQuestion.findMany.mock.calls as [
        [{ select: object }],
      ];
      expect(args.select).not.toHaveProperty('asker');
    });

    it('limits an admin to their gallery', async () => {
      await service.listReceived(admin, { ...query, state: 'waiting' });
      expect(whereOf(artworkQuestion.findMany)).toMatchObject({
        AND: [
          { artwork: { artistProfile: { user: { organizationId: 'org' } } } },
          { answeredAt: null },
          {},
        ],
      });
    });

    it('refuses an admin without a gallery', () => {
      expect(() =>
        service.listReceived(
          { sub: 'x', role: 'GALLERY_ADMIN' } as JwtPayload,
          query,
        ),
      ).toThrow(ForbiddenException);
    });
  });

  describe('answer', () => {
    beforeEach(() =>
      artworkQuestion.findFirst.mockResolvedValue({
        question: 'Soru?',
        artworkId: 'a1',
        askerId: 'asker',
        asker: { email: 'asker@x.com' },
        artwork: { title: 'Sunset' },
      }),
    );

    it('notifies the asker on the first answer', async () => {
      artworkQuestion.updateMany.mockResolvedValue({ count: 1 });
      await service.answer('q1', artist, 'Evet');
      expect(notifications.create).toHaveBeenCalledWith(
        'asker',
        'QUESTION_ANSWERED',
        expect.objectContaining({ questionId: 'q1' }),
      );
      expect(mail.sendQuestionAnswered).toHaveBeenCalled();
    });

    it('stays quiet when an answer is corrected', async () => {
      artworkQuestion.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });
      await service.answer('q1', artist, 'Hayır');
      expect(notifications.create).not.toHaveBeenCalled();
      expect(mail.sendQuestionAnswered).not.toHaveBeenCalled();
    });

    it("is refused on someone else's work", async () => {
      artworkQuestion.findFirst.mockResolvedValue(null);
      await expect(service.answer('q1', artist, 'x')).rejects.toThrow(
        NotFoundException,
      );
      expect(artworkQuestion.updateMany).not.toHaveBeenCalled();
    });
  });

  it('lets only the asker withdraw, and only before an answer', async () => {
    artworkQuestion.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.withdraw('q1', 'asker')).rejects.toThrow(
      NotFoundException,
    );
    expect(whereOf(artworkQuestion.deleteMany)).toEqual({
      id: 'q1',
      askerId: 'asker',
      answeredAt: null,
    });
  });
});
