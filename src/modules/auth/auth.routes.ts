import { Router } from 'express';
import { loginController, meController, registerController } from './auth.controller.js';
import { verifyEmailController } from './auth.email-verification.controller.js';
import { logoutController } from './auth.logout.controller.js';
import { requireAuth } from './auth.middleware.js';

export const authRouter = Router();

authRouter.post('/register', registerController);

authRouter.post('/login', loginController);

authRouter.post('/verify-email', verifyEmailController);

authRouter.post('/logout', requireAuth, logoutController);

authRouter.get('/me', requireAuth, meController);
