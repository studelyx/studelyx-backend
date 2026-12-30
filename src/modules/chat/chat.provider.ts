import { z } from 'zod';
import { AuthError } from '../auth/auth.errors.js';
import { readChatConfiguration, type ChatConfiguration } from './chat.config.js';
import { chatResponseBlocked, chatUnavailable } from './chat.errors.js';
import { CHAT_SYSTEM_INSTRUCTION } from './chat.prompt.js';
import type { ChatRequest } from './chat.schemas.js';

const responseSchema = z.object({
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  candidates: z
    .array(
      z.object({
        finishReason: z.string(),
        content: z
          .object({
            parts: z
              .array(
                z.object({
                  text: z.string().max(4000).optional(),
                  thought: z.boolean().optional(),
                }),
              )
              .max(32),
          })
          .optional(),
      }),
    )
    .max(1)
    .optional(),
});

async function readJson(response: Response): Promise<unknown> {
  if (
    !response.ok ||
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
      'application/json' ||
    !response.body
  )
    throw chatUnavailable();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65536) throw chatUnavailable();
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

export function createGeminiClient(fetchResponse: typeof globalThis.fetch = globalThis.fetch) {
  return {
    async reply(input: ChatRequest, configuration: ChatConfiguration): Promise<string> {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const config = readChatConfiguration({
          AI_CHAT_ENABLED: 'true',
          GEMINI_API_KEY: configuration.apiKey,
          GEMINI_MODEL: configuration.model,
        });
        if (!config) throw chatUnavailable();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`;
        timer = setTimeout(() => controller.abort(), 10000);
        const response = await fetchResponse(url, {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: CHAT_SYSTEM_INSTRUCTION }] },
            contents: [
              ...input.history.map((item) => ({
                role: item.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: item.content }],
              })),
              { role: 'user', parts: [{ text: input.message }] },
            ],
            generationConfig: {
              candidateCount: 1,
              maxOutputTokens: 1024,
              responseMimeType: 'text/plain',
            },
          }),
        });
        const data = responseSchema.parse(await readJson(response));
        if (
          data.promptFeedback?.blockReason &&
          data.promptFeedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED'
        )
          throw chatResponseBlocked();
        const candidate = data.candidates?.[0];
        if (
          candidate &&
          ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(
            candidate.finishReason,
          )
        )
          throw chatResponseBlocked();
        if (!candidate || candidate.finishReason !== 'STOP') throw chatUnavailable();
        const reply = candidate.content?.parts
          .filter((part) => !part.thought && typeof part.text === 'string')
          .map((part) => part.text)
          .join('\n')
          .trim();
        if (!reply || [...reply].length > 4000 || reply.includes(config.apiKey))
          throw chatUnavailable();
        return reply;
      } catch (error) {
        controller.abort();
        if (error instanceof AuthError && error.code === 'CHAT_RESPONSE_BLOCKED') throw error;
        throw chatUnavailable();
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };
}
