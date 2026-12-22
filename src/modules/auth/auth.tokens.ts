import { createHash, randomBytes } from 'node:crypto';

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

function digestToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function createOpaqueToken() {
  const token = randomBytes(TOKEN_BYTES).toString('hex');

  return {
    token,
    tokenHash: digestToken(token),
  };
}

export function hashOpaqueToken(token: unknown): string | null {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    return null;
  }

  return digestToken(token);
}
