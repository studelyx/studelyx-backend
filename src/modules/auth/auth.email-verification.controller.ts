import type { RequestHandler } from 'express';
import { z } from 'zod';
import { resendEmailVerification, verifyEmail } from './auth.email-verification.js';
import { parseRequestBody } from './auth.errors.js';
import { enforceAuthRateLimit } from './auth.middleware.js';
import { emailRequestSchema } from './auth.schemas.js';

const verifyEmailSchema = z
  .object({
    token: z
      .string()
      .regex(/^[a-f0-9]{64}$/, 'El enlace de verificación no tiene un formato válido.'),
  })
  .strict();

export const verifyEmailController: RequestHandler = async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');

  try {
    const { token } = parseRequestBody(verifyEmailSchema, req.body);

    await verifyEmail(token);

    res.status(200).json({
      data: {
        emailVerified: true,
        message: 'Tu correo electrónico fue verificado correctamente.',
      },
    });
  } catch (error) {
    next(error);
  }
};

export const resendVerificationController: RequestHandler = async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');

  try {
    const { email } = parseRequestBody(emailRequestSchema, req.body);

    await enforceAuthRateLimit(res, 'resendVerificationEmail', [email]);

    await resendEmailVerification(email);

    res.status(202).json({
      data: {
        message:
          'Si existe una cuenta pendiente de verificación asociada a este correo, podrás recibir un nuevo enlace.',
      },
    });
  } catch (error) {
    next(error);
  }
};
