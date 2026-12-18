import { validate } from './env.validation';

const base = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  JWT_SECRET: 'test-secret',
};

describe('validate (env)', () => {
  it('accepts a minimal valid config and applies defaults', () => {
    const result = validate(base);

    expect(result.DATABASE_URL).toBe(base.DATABASE_URL);
    expect(result.NODE_ENV).toBe('development');
    expect(result.PORT).toBe(3000);
    expect(result.SMTP_PORT).toBe(587);
  });

  it('throws when DATABASE_URL is missing', () => {
    expect(() => validate({ JWT_SECRET: base.JWT_SECRET })).toThrow();
  });

  it('throws when JWT_SECRET is missing', () => {
    expect(() => validate({ DATABASE_URL: base.DATABASE_URL })).toThrow();
  });

  it('throws when NODE_ENV has an unrecognized value', () => {
    expect(() => validate({ ...base, NODE_ENV: 'staging' })).toThrow();
  });

  it('refuses to echo one-time codes in production', () => {
    const echo = { ...base, AUTH_ECHO_CODES: 'true' };
    expect(() => validate({ ...echo, NODE_ENV: 'production' })).toThrow();
    expect(() => validate(echo)).not.toThrow();
  });

  it('wants a sender address once a mail server is set', () => {
    expect(() => validate({ ...base, SMTP_HOST: 'smtp.x.com' })).toThrow();
  });

  it('coerces a numeric PORT string to a number', () => {
    const result = validate({ ...base, PORT: '4000' });

    expect(result.PORT).toBe(4000);
  });
});
