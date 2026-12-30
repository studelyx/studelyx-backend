import { z } from 'zod';

const text = z
  .string()
  .transform((value) => value.normalize('NFC').trim())
  .pipe(
    z
      .string()
      .min(1)
      .refine((value) => [...value].length <= 1000, 'El texto admite hasta 1000 caracteres.')
      .refine(
        (value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value),
        'El texto contiene caracteres no permitidos.',
      ),
  );

export const chatRequestSchema = z
  .strictObject({
    message: text,
    history: z
      .array(z.strictObject({ role: z.enum(['user', 'assistant']), content: text }))
      .max(6)
      .default([]),
  })
  .superRefine((value, context) => {
    if (
      value.history.length % 2 !== 0 ||
      value.history.some((item, index) => item.role !== (index % 2 === 0 ? 'user' : 'assistant'))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['history'],
        message: 'El historial debe contener pares completos de usuario y asistente.',
      });
    }
  });

export type ChatRequest = z.infer<typeof chatRequestSchema>;
