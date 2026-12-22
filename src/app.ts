import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { env } from './config/env.js';
import { AuthError } from './modules/auth/auth.errors.js';
import { authRouter } from './modules/auth/auth.routes.js';

export const app = express();

app.disable('x-powered-by');

// CORS para el frontend autorizado.
app.use((req, res, next) => {
  const origin = req.headers.origin;

  res.vary('Origin');

  if (origin === env.FRONTEND_URL) {
    res.setHeader('Access-Control-Allow-Origin', origin);

    res.setHeader('Access-Control-Allow-Credentials', 'true');

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');

    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key');
  }

  if (req.method === 'OPTIONS') {
    if (origin !== env.FRONTEND_URL) {
      res.sendStatus(403);
      return;
    }

    res.sendStatus(204);
    return;
  }

  next();
});

app.use(express.json({ limit: '10kb' }));

app.get('/api/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'studelyx-backend',
  });
});

app.use('/api/auth', authRouter);

app.use((_req, res) => {
  res.status(404).json({
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: 'La ruta solicitada no existe.',
    },
  });
});

const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Revisa los datos enviados.',
        details: error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
    return;
  }

  if (error instanceof AuthError) {
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
      },
    });
    return;
  }

  if (error instanceof SyntaxError && 'body' in error) {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'El formato de los datos enviados no es válido.',
      },
    });
    return;
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    error.type === 'entity.too.large'
  ) {
    res.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'La solicitud supera el tamaño permitido.',
      },
    });
    return;
  }

  console.error('Error interno del backend.', {
    type: error instanceof Error ? error.name : 'UnknownError',
  });

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Ocurrió un problema interno. Inténtalo nuevamente.',
    },
  });
};

app.use(errorHandler);
