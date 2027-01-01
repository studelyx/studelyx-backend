import { z } from 'zod';
import { SUPPORTED_CURRENCIES } from '../../config/supported-currencies.js';

export const exchangeRatesQuerySchema = z.strictObject({
  base: z.enum(SUPPORTED_CURRENCIES),
});
