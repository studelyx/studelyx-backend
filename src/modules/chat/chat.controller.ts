import type { RequestHandler } from 'express';
import { RequestValidationError, unsupportedMediaType } from '../auth/auth.errors.js';
import { ChatRateLimitError } from './chat.errors.js';
import { sendChatMessage } from './chat.service.js';

export const sendChatMessageController: RequestHandler = async (req, res, next) => {
  try {
    const hasBody =
      req.headers['transfer-encoding'] !== undefined ||
      Number(req.headers['content-length'] ?? 0) > 0;
    if (hasBody && !req.is('application/json')) throw unsupportedMediaType();
    if (Object.keys(req.query).length)
      throw new RequestValidationError([
        { field: 'query', message: 'Esta operación no admite parámetros de consulta.' },
      ]);
    const data = await sendChatMessage(res.locals.auth?.userId ?? '', req.body);
    res.status(200).json({ data });
  } catch (error) {
    if (error instanceof ChatRateLimitError)
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
    next(error);
  }
};
