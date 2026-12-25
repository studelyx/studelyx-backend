import { Router } from 'express';
import { loginController, meController, registerController } from './auth.controller.js';
import { verifyEmailController } from './auth.email-verification.controller.js';
import { logoutController } from './auth.logout.controller.js';
import { rateLimitByIp, requireAuth } from './auth.middleware.js';

export const authRouter = Router();

authRouter.post('/register', rateLimitByIp('registerIp'), registerController);

authRouter.post('/login', rateLimitByIp('loginIp'), loginController);

authRouter.post('/verify-email', rateLimitByIp('verifyEmailIp'), verifyEmailController);

authRouter.post('/logout', requireAuth, logoutController);

authRouter.get('/me', requireAuth, meController);
