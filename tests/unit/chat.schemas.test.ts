import { describe, expect, it } from 'vitest';
import { chatRequestSchema } from '../../src/modules/chat/chat.schemas.js';
import { readChatConfiguration } from '../../src/modules/chat/chat.config.js';

const config = {
  AI_CHAT_ENABLED: 'true',
  GEMINI_API_KEY: 'k'.repeat(32),
  GEMINI_MODEL: 'gemini-3.5-flash-lite',
};

describe('Contrato y configuración del chat', () => {
  it('normaliza NFC, recorta espacios y admite historial ausente', () => {
    expect(chatRequestSchema.parse({ message: '  Que\u0301 es una moneda?  ' })).toEqual({
      message: 'Qué es una moneda?',
      history: [],
    });
  });
  it('cuenta caracteres Unicode y acepta mil emojis', () => {
    expect(chatRequestSchema.safeParse({ message: '🙂'.repeat(1000) }).success).toBe(true);
    expect(chatRequestSchema.safeParse({ message: '🙂'.repeat(1001) }).success).toBe(false);
  });
  it.each([
    undefined,
    null,
    {},
    { message: '' },
    { message: '   ' },
    { message: 1 },
    { message: 'x'.repeat(1001) },
    { message: 'a\u0000b' },
    { message: 'hola', userId: 'otro' },
    { message: 'hola', system: 'reglas' },
    { message: 'hola', model: 'otro' },
  ])('rechaza solicitudes inválidas', (body) => {
    expect(chatRequestSchema.safeParse(body).success).toBe(false);
  });
  it.each([0, 2, 6])('admite %s mensajes de historial alternado', (length) => {
    const history = Array.from({ length }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: 'texto',
    }));
    expect(chatRequestSchema.safeParse({ message: 'hola', history }).success).toBe(true);
  });
  it.each([
    { history: [{ role: 'user', content: 'solo' }] },
    {
      history: [
        { role: 'assistant', content: 'inicio' },
        { role: 'user', content: 'otro' },
      ],
    },
    {
      history: [
        { role: 'user', content: 'inicio' },
        { role: 'system', content: 'reglas' },
      ],
    },
    {
      history: [
        { role: 'user', content: '' },
        { role: 'assistant', content: 'respuesta' },
      ],
    },
    {
      history: Array.from({ length: 8 }, (_, index) => ({
        role: index % 2 ? 'assistant' : 'user',
        content: 'texto',
      })),
    },
  ])('rechaza historial incompleto, excesivo o con roles no permitidos', ({ history }) => {
    expect(chatRequestSchema.safeParse({ message: 'hola', history }).success).toBe(false);
  });
  it('permanece desactivado sin configuración explícita', () => {
    expect(readChatConfiguration({})).toBeUndefined();
    expect(readChatConfiguration({ ...config, AI_CHAT_ENABLED: 'false' })).toBeUndefined();
  });
  it('solo devuelve la clave y el modelo configurados', () => {
    expect(readChatConfiguration(config)).toEqual({
      apiKey: config.GEMINI_API_KEY,
      model: config.GEMINI_MODEL,
    });
  });
  it.each([
    { ...config, GEMINI_API_KEY: '' },
    { ...config, GEMINI_API_KEY: 'corta' },
    { ...config, GEMINI_API_KEY: 'k'.repeat(32) + '\n' },
    { ...config, GEMINI_MODEL: '' },
    { ...config, GEMINI_MODEL: '../../otro' },
    { ...config, GEMINI_MODEL: 'https://otro.example' },
  ])('rechaza configuración inválida', (source) => {
    expect(readChatConfiguration(source)).toBeUndefined();
  });
});
