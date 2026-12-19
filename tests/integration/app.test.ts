import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

describe('Studelyx Backend API', () => {
  let app: Express;

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://test:test@localhost:5432/studelyx_test');

    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173');
    vi.stubEnv('NODE_ENV', 'test');

    const application = await import('../../src/app.js');

    app = application.app;
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  describe('GET /api/health', () => {
    it('debe responder HTTP 200 con el estado del backend', async () => {
      const response = await request(app).get('/api/health');

      expect(response.status).toBe(200);

      expect(response.body).toEqual({
        status: 'ok',
        service: 'studelyx-backend',
      });
    });
  });

  describe('Rutas inexistentes', () => {
    it('debe responder HTTP 404 cuando la ruta no existe', async () => {
      const response = await request(app).get('/api/ruta-inexistente');

      expect(response.status).toBe(404);

      expect(response.body.error).toEqual({
        code: 'ROUTE_NOT_FOUND',
        message: 'La ruta solicitada no existe.',
      });
    });
  });

  describe('Validación JSON', () => {
    it('debe responder HTTP 400 cuando el JSON es inválido', async () => {
      const response = await request(app)
        .post('/api/test')
        .set('Content-Type', 'application/json')
        .send('{"nombre":');

      expect(response.status).toBe(400);

      expect(response.body.error).toEqual({
        code: 'INVALID_JSON',
        message: 'El formato de los datos enviados no es válido.',
      });
    });
  });

  describe('CORS', () => {
    it('debe permitir el origen autorizado del frontend', async () => {
      const response = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');

      expect(response.status).toBe(200);

      expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });
  });
});
