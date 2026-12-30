import { Router } from 'express';
import { requireAuth } from '../auth/auth.middleware.js';
import { getCurrenciesController } from './currencies.controller.js';

export const currenciesRouter = Router();

currenciesRouter.get('/', requireAuth, getCurrenciesController);
