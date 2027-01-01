import { Router } from 'express';
import { requireAuth } from '../auth/auth.middleware.js';
import { getWalletController } from './wallet.controller.js';

export const walletRouter = Router();

walletRouter.get(
  '/',
  (_req, res, next) => {
    res.locals.walletStartedAt = performance.now();
    next();
  },
  requireAuth,
  getWalletController,
);
