import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_ATTEMPTS, MAX_CODES_PER_HOUR, OtpService } from './otp.service';

const EMAIL = 'ada@example.com';

describe('OtpService', () => {
  let codes: {
    findMany: jest.Mock;
    findFirst: jest.Mock;
    updateMany: jest.Mock;
    deleteMany: jest.Mock;
    create: jest.Mock;
    delete: jest.Mock;
  };
  let service: OtpService;
  const deliver = jest.fn<Promise<void>, [string]>();
  const secondsAgo = (s: number) => ({
    createdAt: new Date(Date.now() - s * 1000),
  });

  beforeEach(() => {
    deliver.mockReset().mockResolvedValue(undefined);
    codes = {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'code-1' }),
      delete: jest.fn(),
    };
    service = new OtpService({
      verificationCode: codes,
    } as unknown as PrismaService);
  });

  it('delivers a 6-digit code and stores only its hash', async () => {
    const code = await service.send(EMAIL, 'LOGIN', deliver);
    expect(code).toMatch(/^\d{6}$/);
    expect(deliver).toHaveBeenCalledWith(code);
    const [[{ data }]] = codes.create.mock.calls as [
      [{ data: { codeHash: string } }],
    ];
    expect(JSON.stringify(data)).not.toContain(code);
    expect(await bcrypt.compare(code, data.codeHash)).toBe(true);
  });

  it('refuses a second code within the cooldown, saying how long to wait', async () => {
    codes.findMany.mockResolvedValue([secondsAgo(20)]);
    const error = await service
      .send(EMAIL, 'LOGIN', deliver)
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'CODE_COOLDOWN' });
    expect(deliver).not.toHaveBeenCalled();
  });

  it('caps the codes per hour', async () => {
    codes.findMany.mockResolvedValue(
      Array.from({ length: MAX_CODES_PER_HOUR }, (_, i) =>
        secondsAgo(120 + i * 60),
      ),
    );
    await expect(service.send(EMAIL, 'LOGIN', deliver)).rejects.toMatchObject({
      code: 'CODE_LIMIT',
    });
  });

  it('a failed delivery removes the code, so the user can retry at once', async () => {
    deliver.mockRejectedValue(new Error('smtp down'));
    await expect(service.send(EMAIL, 'LOGIN', deliver)).rejects.toMatchObject({
      code: 'MAIL_FAILED',
    });
    expect(codes.delete).toHaveBeenCalledWith({ where: { id: 'code-1' } });
  });

  describe('verify', () => {
    beforeEach(async () => {
      codes.findFirst.mockResolvedValue({
        id: 'code-1',
        codeHash: await bcrypt.hash('123456', 4),
      });
    });

    it('consumes a right code', async () => {
      await service.verify(EMAIL, 'LOGIN', '123456');
      expect(codes.updateMany).toHaveBeenCalledTimes(2);
    });

    it('rejects a wrong code but counts the attempt', async () => {
      await expect(
        service.verify(EMAIL, 'LOGIN', '000000'),
      ).rejects.toMatchObject({ code: 'INVALID_CODE' });
      expect(codes.updateMany).toHaveBeenCalledTimes(1);
      expect(codes.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { attempts: { increment: 1 } } }),
      );
    });

    it('rejects even the right code when it is expired or out of attempts', async () => {
      codes.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.verify(EMAIL, 'LOGIN', '123456'),
      ).rejects.toMatchObject({ code: 'INVALID_CODE' });
      const [[{ where }]] = codes.updateMany.mock.calls as [
        [{ where: object }],
      ];
      expect(where).toMatchObject({ attempts: { lt: MAX_ATTEMPTS } });
    });

    it('lets only one of two simultaneous uses through', async () => {
      codes.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      await expect(
        service.verify(EMAIL, 'LOGIN', '123456'),
      ).rejects.toMatchObject({ code: 'INVALID_CODE' });
    });
  });
});
