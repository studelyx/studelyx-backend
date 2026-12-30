import { Router } from 'express';
import { requireAuth } from '../auth/auth.middleware.js';
import { previewConversionController } from './conversions.controller.js';

export const conversionsRouter = Router();
conversionsRouter.post('/', requireAuth, previewConversionController);
