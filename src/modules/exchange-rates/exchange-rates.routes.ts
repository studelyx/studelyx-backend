import { Router } from 'express';
import { requireAuth } from '../auth/auth.middleware.js';
import { getExchangeRatesController } from './exchange-rates.controller.js';

export const exchangeRatesRouter = Router();

exchangeRatesRouter.get('/', requireAuth, getExchangeRatesController);
