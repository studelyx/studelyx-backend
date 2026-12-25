import { env } from '../../config/env.js';
import { readJwtAccessSecret } from '../../config/service-env.js';
import { AuthError } from './auth.errors.js';
import { createAccessTokenService } from './auth.jwt.js';
import { hashOpaqueToken } from './auth.tokens.js';

export function getAccessTokenService() {
  const secret = readJwtAccessSecret();

  if (!secret) {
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

export function readRefreshCookie(cookieHeader: string | undefined): string | null | undefined {
  const prefix = `${REFRESH_COOKIE_NAME}=`;

  const matchingCookies =
    cookieHeader
      ?.split(';')
      .map((cookie) => cookie.trim())
      .filter((cookie) => cookie.split('=', 1)[0]?.trim() === REFRESH_COOKIE_NAME) ?? [];

  if (matchingCookies.length === 0) {
    return undefined;
  }

  if (matchingCookies.length !== 1) {
    return null;
  }

  const [cookie] = matchingCookies;

  if (!cookie.startsWith(prefix)) {
    return null;
  }

  const token = cookie.slice(prefix.length);

  return hashOpaqueToken(token) ? token : null;
}
