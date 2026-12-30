import { AuthError, parseRequestBody } from '../auth/auth.errors.js';
import { consumeAuthRateLimit } from '../auth/auth.rate-limit.js';
import { readChatConfiguration } from './chat.config.js';
import { ChatRateLimitError, chatUnavailable } from './chat.errors.js';
import { createGeminiClient } from './chat.provider.js';
import { chatRequestSchema } from './chat.schemas.js';

const client = createGeminiClient();

export async function sendChatMessage(userId: string, input: unknown) {
  if (!userId) throw new AuthError(401, 'UNAUTHORIZED', 'Debes iniciar sesión para continuar.');
  const data = parseRequestBody(chatRequestSchema, input);
  const config = readChatConfiguration();
  if (!config) throw chatUnavailable();
  let limit;
  try {
    limit = await consumeAuthRateLimit('chatUser', [userId]);
  } catch {
    throw chatUnavailable();
  }
  if (!limit.allowed) throw new ChatRateLimitError(limit.retryAfterSeconds);
  const reply = await client.reply(data, config);
  return { reply, provider: 'gemini' as const, model: config.model };
}
