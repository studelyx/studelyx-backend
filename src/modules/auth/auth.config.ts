import { Buffer } from 'node:buffer';
import { env } from '../../config/env.js';
import { AuthError } from './auth.errors.js';
import { createAccessTokenService } from './auth.jwt.js';

export function getAccessTokenService() {
  const secret = process.env.JWT_ACCESS_SECRET;

  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new AuthError(
      503,
      'AUTH_UNAVAILABLE',
      'El inicio de sesión no está disponible temporalmente.',
    );
  }

  return createAccessTokenService({
    secret,
    issuer: 'studelyx-backend',
    audience: 'studelyx-wallet',
  });
}

export const refreshCookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api/auth',
};

export const REFRESH_COOKIE_NAME = 'studelyx_refresh';
