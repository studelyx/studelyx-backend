import express, { type ErrorRequestHandler } from 'express';
import { env } from './config/env.js';

export const app = express();

app.disable('x-powered-by');

// CORS: permite solicitudes únicamente desde el frontend autorizado.
app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (origin === env.FRONTEND_URL) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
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

// Procesamiento de solicitudes JSON.
app.use(express.json({ limit: '10kb' }));

// Health check.
app.get('/api/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'studelyx-backend',
  });
});

// Ruta no encontrada.
app.use((_req, res) => {
  res.status(404).json({
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: 'La ruta solicitada no existe.',
    },
  });
});

// Manejo centralizado de errores.
const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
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

  console.error('Error interno:', error);

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Ocurrió un problema interno. Inténtalo nuevamente.',
    },
  });
};

app.use(errorHandler);
