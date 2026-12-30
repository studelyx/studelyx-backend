import type { RequestHandler } from 'express';
import { listActiveCurrencies } from './currencies.service.js';

export const getCurrenciesController: RequestHandler = async (_req, res, next) => {
  try {
    const currencies = await listActiveCurrencies();

    res.status(200).json({ data: currencies });
  } catch (error) {
    next(error);
  }
};
