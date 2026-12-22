import type { RequestHandler } from 'express';
import { getAccessTokenService } from './auth.config.js';
import { AuthError } from './auth.errors.js';
import { requireAuthSession } from './auth.session.js';

export const requireAuth: RequestHandler = async (req, res, next) => {
  try {
    const authorization = req.headers.authorization;

    const match = authorization?.match(/^Bearer ([^\s]+)$/i);

    const token = match?.[1];

    if (!token) {
      throw new AuthError(401, 'UNAUTHORIZED', 'Debes iniciar sesión para continuar.');
    }

    const accessTokens = getAccessTokenService();
    const identity = accessTokens.verify(token);

    await requireAuthSession(identity.userId, identity.sessionId);

    res.locals.auth = identity;

    next();
  } catch (error) {
    next(error);
  }
};
