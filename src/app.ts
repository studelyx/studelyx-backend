import express, { type ErrorRequestHandler } from 'express';
import { env } from './config/env.js';
import {
  AuthError,
  RequestValidationError,
  unsupportedMediaType,
} from './modules/auth/auth.errors.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { currenciesRouter } from './modules/currencies/currencies.routes.js';
import { walletRouter } from './modules/wallet/wallet.routes.js';
import { exchangeRatesRouter } from './modules/exchange-rates/exchange-rates.routes.js';

export const app = express();

app.disable('x-powered-by');

// Incluye errores anteriores al controlador y solicitudes OPTIONS.
app.use(
  ['/api/auth', '/api/wallet', '/api/currencies', '/api/exchange-rates'],
  (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');

    next();
  },
);

// CORS para el frontend autorizado.
app.use((req, res, next) => {
  const origin = req.headers.origin;

  res.vary('Origin');

  if (origin === env.FRONTEND_URL) {
    res.setHeader('Access-Control-Allow-Origin', origin);

    res.setHeader('Access-Control-Allow-Credentials', 'true');

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');

    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key');

    res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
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

// Clasifica los errores anteriores a las rutas de negocio.
const jsonErrorHandler: ErrorRequestHandler = (error: unknown, _req, _res, next) => {
  if (typeof error !== 'object' || error === null) {
    next(error);
    return;
  }

  const type = 'type' in error ? error.type : undefined;

  if (type === 'entity.too.large') {
    next(new AuthError(413, 'PAYLOAD_TOO_LARGE', 'La solicitud supera el tamaño permitido.'));
    return;
  }

  if (type === 'charset.unsupported' || type === 'encoding.unsupported') {
    next(unsupportedMediaType());
    return;
  }

  if (
    type === 'entity.parse.failed' ||
    type === 'request.size.invalid' ||
    type === 'request.aborted' ||
    (error instanceof SyntaxError && 'body' in error) ||
    ('status' in error && error.status === 400)
  ) {
    next(new AuthError(400, 'INVALID_JSON', 'El formato de los datos enviados no es válido.'));
    return;
  }

  next(error);
};

app.use(jsonErrorHandler);

app.get('/api/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'studelyx-backend',
  });
});

app.use('/api/auth', authRouter);
app.use('/api/wallet', walletRouter);
app.use('/api/currencies', currenciesRouter);
app.use('/api/exchange-rates', exchangeRatesRouter);

app.use((_req, res) => {
  res.status(404).json({
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: 'La ruta solicitada no existe.',
    },
  });
});

const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof RequestValidationError) {
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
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

  console.error('Error interno del backend.', {
    type: error instanceof Error ? 'Error' : 'UnknownError',
  });

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Ocurrió un problema interno. Inténtalo nuevamente.',
    },
  });
};

app.use(errorHandler);
