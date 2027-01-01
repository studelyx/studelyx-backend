export const SUPPORTED_CURRENCIES = ['USD', 'ARS', 'COP', 'PEN'] as const;

export type SupportedCurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];
