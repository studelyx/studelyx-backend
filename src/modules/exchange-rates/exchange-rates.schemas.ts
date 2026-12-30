import { z } from 'zod';

export const exchangeRatesQuerySchema = z.strictObject({
  base: z.enum(['USD', 'COP', 'PEN', 'ARS']),
});
