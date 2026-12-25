import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { getAccessTokenService, REFRESH_COOKIE_NAME, refreshCookieOptions } from './auth.config.js';
import { sendEmailVerification } from './auth.email-verification.js';
import { AuthError, parseRequestBody } from './auth.errors.js';
import { getCurrentUser, loginUser } from './auth.login.js';
import { enforceAuthRateLimit, getAuthClientIp } from './auth.middleware.js';
import { registerUser } from './auth.register.js';
import { loginSchema, registerSchema } from './auth.schemas.js';

export const registerController: RequestHandler = async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');

  try {
    const input = parseRequestBody(registerSchema, req.body);
    const result = await registerUser(input);

    const { wallet, ...user } = result;

    if (!wallet) {
      throw new Error('El registro no devolvió una billetera.');
    }

    let emailVerificationSent = false;

    try {
      await sendEmailVerification(user.id);
      emailVerificationSent = true;
    } catch {
      console.error('Cuenta creada; no se pudo completar el envío de verificación.');
    }

    res.status(201).json({
      data: {
        user,
        requiresEmailVerification: true,
        emailVerificationSent,

        message: emailVerificationSent
          ? 'Cuenta creada. Revisa tu correo para verificarla.'
          : 'Cuenta creada. No pudimos enviar el correo de verificación. El envío queda pendiente.',

        wallet: {
          id: wallet.id,
          balances: wallet.balances.map((balance) => ({
            currencyCode: balance.currencyCode,
            amount: balance.amount.toFixed(2),
          })),
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

export const loginController: RequestHandler = async (req, res, next) => {
  try {
    const origin = req.headers.origin;

    if (origin && origin !== env.FRONTEND_URL) {
      throw new AuthError(
        403,
        'ORIGIN_NOT_ALLOWED',
        'El origen de la solicitud no está autorizado.',
      );
    }

    const input = parseRequestBody(loginSchema, req.body);
    const clientIp = getAuthClientIp(req);

    await enforceAuthRateLimit(res, 'loginEmailIp', [input.email, clientIp]);

    await enforceAuthRateLimit(res, 'loginEmail', [input.email]);

    const result = await loginUser(input, getAccessTokenService());

    res.setHeader('Cache-Control', 'no-store');
    res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, {
      ...refreshCookieOptions,
      expires: result.refreshExpiresAt,
    });

    res.status(200).json({
      data: {
        user: result.user,
        accessToken: result.accessToken,
        expiresIn: result.expiresIn,
        tokenType: result.tokenType,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const meController: RequestHandler = async (_req, res, next) => {
  try {
    const identity = res.locals.auth as
      | {
          userId: string;
          sessionId: string;
        }
      | undefined;

    if (!identity) {
      throw new AuthError(401, 'UNAUTHORIZED', 'Debes iniciar sesión para continuar.');
    }

    const user = await getCurrentUser(identity.userId);

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      data: user,
    });
  } catch (error) {
    next(error);
  }
};
