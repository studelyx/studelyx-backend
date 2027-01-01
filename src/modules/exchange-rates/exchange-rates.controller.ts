import type { RequestHandler } from 'express';
import { parseRequestBody } from '../auth/auth.errors.js';
import { exchangeRatesQuerySchema } from './exchange-rates.schemas.js';
import { getExchangeRates } from './exchange-rates.service.js';

export const getExchangeRatesController: RequestHandler = async (req, res, next) => {
  try {
    const { base } = parseRequestBody(exchangeRatesQuerySchema, req.query);
    const data = await getExchangeRates(base);

    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
};
