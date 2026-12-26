import { Router } from 'express';
import {
  forgotPasswordController,
  loginController,
  meController,
  refreshController,
  registerController,
} from './auth.controller.js';
import {
  resendVerificationController,
  verifyEmailController,
} from './auth.email-verification.controller.js';
import { logoutController } from './auth.logout.controller.js';
import { rateLimitByIp, requireAuth } from './auth.middleware.js';

export const authRouter = Router();

authRouter.post('/register', rateLimitByIp('registerIp'), registerController);
authRouter.post('/login', rateLimitByIp('loginIp'), loginController);
authRouter.post('/refresh', refreshController);
authRouter.post('/verify-email', rateLimitByIp('verifyEmailIp'), verifyEmailController);

authRouter.post(
  '/resend-verification',
  rateLimitByIp('resendVerificationIp'),
  resendVerificationController,
);

authRouter.post('/forgot-password', rateLimitByIp('forgotPasswordIp'), forgotPasswordController);

authRouter.post('/logout', logoutController);
authRouter.get('/me', requireAuth, meController);
