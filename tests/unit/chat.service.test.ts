import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../../src/modules/auth/auth.errors.js';

const mocks = vi.hoisted(() => ({ limit: vi.fn(), reply: vi.fn() }));
vi.mock('../../src/modules/auth/auth.rate-limit.js', () => ({ consumeAuthRateLimit: mocks.limit }));
vi.mock('../../src/modules/chat/chat.provider.js', () => ({
  createGeminiClient: () => ({ reply: mocks.reply }),
}));
import { sendChatMessage } from '../../src/modules/chat/chat.service.js';

beforeEach(() => {
  vi.stubEnv('AI_CHAT_ENABLED', 'true');
  vi.stubEnv('GEMINI_API_KEY', 'k'.repeat(32));
  vi.stubEnv('GEMINI_MODEL', 'gemini-3.5-flash-lite');
  mocks.limit.mockResolvedValue({ allowed: true });
  mocks.reply.mockResolvedValue('Respuesta educativa.');
});
afterEach(() => vi.unstubAllEnvs());

describe('Servicio del chat educativo', () => {
  it('limita por identidad autenticada y solo envía el mensaje normalizado al cliente', async () => {
    expect(await sendChatMessage('user-1', { message: ' hola ' })).toEqual({
      reply: 'Respuesta educativa.',
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
    });
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith('chatUser', ['user-1']);
    expect(mocks.reply.mock.calls[0][0]).toEqual({ message: 'hola', history: [] });
    expect(mocks.reply.mock.calls[0][0]).not.toHaveProperty('userId');
  });
  it('no permite llamadas sin identidad', async () => {
    await expect(sendChatMessage('', { message: 'hola' })).rejects.toMatchObject({ status: 401 });
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('rechaza campos adicionales antes del limitador', async () => {
    await expect(
      sendChatMessage('user-1', { message: 'hola', userId: 'otro' }),
    ).rejects.toMatchObject({ status: 400 });
    expect(mocks.limit).not.toHaveBeenCalled();
  });
  it.each(['false', ''])('permanece desactivado con AI_CHAT_ENABLED=%s', async (enabled) => {
    vi.stubEnv('AI_CHAT_ENABLED', enabled);
    await expect(sendChatMessage('user-1', { message: 'hola' })).rejects.toMatchObject({
      status: 503,
      code: 'CHAT_UNAVAILABLE',
    });
    expect(mocks.limit).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('no llama al proveedor si falta la clave', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    await expect(sendChatMessage('user-1', { message: 'hola' })).rejects.toMatchObject({
      code: 'CHAT_UNAVAILABLE',
    });
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('rechaza el exceso de mensajes e informa la espera', async () => {
    mocks.limit.mockResolvedValue({ allowed: false, retryAfterSeconds: 47 });
    await expect(sendChatMessage('user-1', { message: 'hola' })).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMIT_EXCEEDED',
      retryAfterSeconds: 47,
    });
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('no consulta al proveedor si PostgreSQL no puede aplicar el límite', async () => {
    mocks.limit.mockRejectedValue(new Error('Detalle privado'));
    await expect(sendChatMessage('user-1', { message: 'hola' })).rejects.toMatchObject({
      status: 503,
      code: 'CHAT_UNAVAILABLE',
    });
    expect(mocks.reply).not.toHaveBeenCalled();
  });
  it('conserva un bloqueo controlado del proveedor', async () => {
    mocks.reply.mockRejectedValue(
      new AuthError(422, 'CHAT_RESPONSE_BLOCKED', 'Reformula el mensaje.'),
    );
    await expect(sendChatMessage('user-1', { message: 'hola' })).rejects.toMatchObject({
      status: 422,
      code: 'CHAT_RESPONSE_BLOCKED',
    });
  });
});
