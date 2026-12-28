import { Router, type RequestHandler } from 'express';
import {
  forgotPasswordController,
  loginController,
  meController,
  refreshController,
  registerController,
  resetPasswordController,
} from './auth.controller.js';
import {
  resendVerificationController,
  verifyEmailController,
} from './auth.email-verification.controller.js';
import { unsupportedMediaType } from './auth.errors.js';
import { logoutController } from './auth.logout.controller.js';
import { rateLimitByIp, requireAuth } from './auth.middleware.js';

export const authRouter = Router();

const requireJsonContentType: RequestHandler = (req, _res, next) => {
  const hasBody =
    req.headers['transfer-encoding'] !== undefined ||
    Number(req.headers['content-length'] ?? 0) > 0;

  if (hasBody && !req.is('application/json')) {
    next(unsupportedMediaType());
    return;
  }

  // Los cuerpos ausentes siguen sujetos a la validación de campos.
  next();
};

authRouter.post(
  '/register',
  rateLimitByIp('registerIp'),
  requireJsonContentType,
  registerController,
);

authRouter.post('/login', rateLimitByIp('loginIp'), requireJsonContentType, loginController);

authRouter.post('/refresh', refreshController);

authRouter.post(
  '/verify-email',
  rateLimitByIp('verifyEmailIp'),
  requireJsonContentType,
  verifyEmailController,
);

authRouter.post(
  '/resend-verification',
  rateLimitByIp('resendVerificationIp'),
  requireJsonContentType,
  resendVerificationController,
);

authRouter.post(
  '/forgot-password',
  rateLimitByIp('forgotPasswordIp'),
  requireJsonContentType,
  forgotPasswordController,
);

authRouter.post(
  '/reset-password',
  rateLimitByIp('resetPasswordIp'),
  requireJsonContentType,
  resetPasswordController,
);

authRouter.post('/logout', logoutController);

authRouter.get('/me', requireAuth, meController);
