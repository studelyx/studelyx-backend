import { z } from 'zod';

export const conversionSchema = z
  .strictObject({
    sourceCurrencyCode: z.enum(['USD', 'COP', 'PEN', 'ARS']),
    targetCurrencyCode: z.enum(['USD', 'COP', 'PEN', 'ARS']),
    amount: z
      .string()
      .max(21)
      .regex(/^(0|[1-9]\d{0,11})(\.\d{1,8})?$/)
      .refine((value) => /[1-9]/.test(value), 'El importe debe ser mayor que cero.'),
  })
  .refine((value) => value.sourceCurrencyCode !== value.targetCurrencyCode, {
    message: 'Selecciona una moneda de destino diferente de la de origen.',
    path: ['targetCurrencyCode'],
  });
