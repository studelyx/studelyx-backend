import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../../src/config/database.js', () => ({ prisma: { $queryRaw: mocks.query } }));
import { consumeAuthRateLimit } from '../../src/modules/auth/auth.rate-limit.js';

beforeEach(() => vi.stubEnv('AUTH_RATE_LIMIT_SECRET', 'f'.repeat(64)));
afterEach(() => vi.unstubAllEnvs());

describe('Política persistente del chat', () => {
  it.each([1, 10])('permite el intento %s', async (attempts) => {
    mocks.query.mockResolvedValue([{ attempts, retryAfterSeconds: 60 }]);
    expect(await consumeAuthRateLimit('chatUser', ['user-1'])).toEqual({ allowed: true });
  });
  it('rechaza el intento once y conserva la espera calculada por PostgreSQL', async () => {
    mocks.query.mockResolvedValue([{ attempts: 11, retryAfterSeconds: 25 }]);
    expect(await consumeAuthRateLimit('chatUser', ['user-1'])).toEqual({
      allowed: false,
      retryAfterSeconds: 25,
    });
    const values = mocks.query.mock.calls[0].slice(1);
    expect(values).toContain(10);
    expect(values).toContain(60);
    expect(values).not.toContain('user-1');
    expect(values[0]).toMatch(/^[a-f0-9]{64}$/);
  });
});
