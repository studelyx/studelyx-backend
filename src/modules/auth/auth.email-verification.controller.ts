import type { RequestHandler } from 'express';
import { z } from 'zod';
import { verifyEmail } from './auth.email-verification.js';
import { parseRequestBody } from './auth.errors.js';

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
