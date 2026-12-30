import { AuthError } from '../auth/auth.errors.js';

export function chatUnavailable(): AuthError {
  return new AuthError(
    503,
    'CHAT_UNAVAILABLE',
    'El asistente educativo no está disponible temporalmente.',
  );
}

export function chatResponseBlocked(): AuthError {
  return new AuthError(
    422,
    'CHAT_RESPONSE_BLOCKED',
    'No se pudo generar una respuesta para ese mensaje. Intenta reformularlo.',
  );
}

export class ChatRateLimitError extends AuthError {
  constructor(public readonly retryAfterSeconds: number) {
    super(429, 'RATE_LIMIT_EXCEEDED', 'Has alcanzado el límite de mensajes. Inténtalo más tarde.');
    this.name = 'ChatRateLimitError';
  }
}
