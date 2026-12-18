import { Readable } from 'node:stream';
import type { Response } from 'express';
import type { R2Service } from '../common/r2/r2.service';
import type { ImageCompressionService } from '../common/image/image-compression.service';
import {
  THROTTLER_LIMIT,
  THROTTLER_TTL,
} from '@nestjs/throttler/dist/throttler.constants';
import {
  FILES_RATE_LIMIT_DEFAULT,
  FILES_RATE_LIMIT_TTL,
  FilesController,
  resolveFilesRateLimit,
} from './files.controller';

describe('FilesController rate limit', () => {
  it('overrides the global limit with its own, env-resolved one', () => {
    const limit = Reflect.getMetadata(
      `${THROTTLER_LIMIT}default`,
      FilesController,
    ) as unknown;
    expect(typeof limit).toBe('function');
    expect(
      Reflect.getMetadata(`${THROTTLER_TTL}default`, FilesController),
    ).toBe(FILES_RATE_LIMIT_TTL);
  });

  it('defaults to a limit an exhibition load fits into many times over', () => {
    expect(resolveFilesRateLimit({})).toBe(FILES_RATE_LIMIT_DEFAULT);
    // An exhibition load (~20 images + thumbnails) must fit many times over.
    expect(FILES_RATE_LIMIT_DEFAULT).toBeGreaterThanOrEqual(500);
  });

  it('uses FILES_RATE_LIMIT_MAX when set', () => {
    expect(resolveFilesRateLimit({ FILES_RATE_LIMIT_MAX: '5000' })).toBe(5000);
  });

  it('falls back to the default on an unusable value', () => {
    expect(resolveFilesRateLimit({ FILES_RATE_LIMIT_MAX: 'abc' })).toBe(
      FILES_RATE_LIMIT_DEFAULT,
    );
    expect(resolveFilesRateLimit({ FILES_RATE_LIMIT_MAX: '0' })).toBe(
      FILES_RATE_LIMIT_DEFAULT,
    );
  });
});

describe('FilesController image sizes', () => {
  const setup = (contentType: string) => {
    const compressToWebp = jest.fn().mockResolvedValue({
      buffer: Buffer.from('small'),
      contentType: 'image/webp',
    });
    const set = jest.fn();
    const controller = new FilesController(
      {
        getObject: () =>
          Promise.resolve({
            body: Readable.from([Buffer.from('big')]),
            contentType,
          }),
      } as unknown as R2Service,
      { compressToWebp } as unknown as ImageCompressionService,
    );
    return { controller, compressToWebp, res: { set } as unknown as Response };
  };

  it('sends a smaller copy of an image when asked', async () => {
    const { controller, compressToWebp, res } = setup('image/webp');
    await controller.getFile('VEA/a.webp', res, '480');
    expect(compressToWebp).toHaveBeenCalledWith(Buffer.from('big'), {
      maxEdgePx: 480,
    });
  });

  it('leaves the image alone without a size, and other files always', async () => {
    const image = setup('image/webp');
    await image.controller.getFile('VEA/a.webp', image.res);
    expect(image.compressToWebp).not.toHaveBeenCalled();
    const model = setup('model/gltf-binary');
    await model.controller.getFile('VEA/a.glb', model.res, '480');
    expect(model.compressToWebp).not.toHaveBeenCalled();
  });

  it('refuses a size that is not offered', async () => {
    const { controller, res } = setup('image/webp');
    await expect(controller.getFile('VEA/a.webp', res, '481')).rejects.toThrow(
      'Invalid size',
    );
  });
});
