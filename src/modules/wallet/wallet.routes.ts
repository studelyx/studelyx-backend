import { Router } from 'express';
import { requireAuth } from '../auth/auth.middleware.js';
import { getWalletController } from './wallet.controller.js';

export const walletRouter = Router();

walletRouter.get('/', requireAuth, getWalletController);
