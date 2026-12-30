import { z } from 'zod';

const configurationSchema = z.object({
  AI_CHAT_ENABLED: z.literal('true'),
  GEMINI_API_KEY: z
    .string()
    .min(20)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/),
  GEMINI_MODEL: z
    .string()
    .min(1)
    .max(80)
    .regex(/^gemini-[a-z0-9]+(?:[.-][a-z0-9]+)*$/),
});

export function readChatConfiguration(source: NodeJS.ProcessEnv = process.env) {
  const result = configurationSchema.safeParse(source);
  if (!result.success) return undefined;
  return { apiKey: result.data.GEMINI_API_KEY, model: result.data.GEMINI_MODEL };
}

export type ChatConfiguration = NonNullable<ReturnType<typeof readChatConfiguration>>;
