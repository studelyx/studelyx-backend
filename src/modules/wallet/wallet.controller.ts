import type { RequestHandler } from 'express';
import { AuthError } from '../auth/auth.errors.js';
import { getOwnWallet } from './wallet.service.js';

export const getWalletController: RequestHandler = async (_req, res, next) => {
  try {
    const identity = res.locals.auth as { userId: string; sessionId: string } | undefined;

    if (!identity?.userId) {
      throw new AuthError(401, 'UNAUTHORIZED', 'Debes iniciar sesión para continuar.');
    }

    const wallet = await getOwnWallet(identity.userId, res.locals.walletStartedAt);

    res.status(200).json({ data: wallet });
  } catch (error) {
    next(error);
  }
};
