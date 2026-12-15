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
