import { Router } from 'express';
import { requireAuth } from '../auth/auth.middleware.js';
import { sendChatMessageController } from './chat.controller.js';

export const chatRouter = Router();
chatRouter.post('/messages', requireAuth, sendChatMessageController);
