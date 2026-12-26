import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  readAuthRateLimitSecret,
  readEmailConfig,
  readInitialUsdBalance,
  readJwtAccessSecret,
} from '../../src/config/service-env.js';

vi.mock('dotenv/config', () => ({}));

const databaseUrl = 'postgresql://test:test@127.0.0.1:1/studelyx_test';
const validEnvironment = {
  NODE_ENV: 'test',
  DATABASE_URL: databaseUrl,
};

let esquemaEntorno: typeof import('../../src/config/env.js').esquemaEntorno;

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('DATABASE_URL', databaseUrl);
  vi.stubEnv('FRONTEND_URL', 'http://localhost:5173');
  vi.stubEnv('PORT', '3000');

  const configuration = await import('../../src/config/env.js');
  esquemaEntorno = configuration.esquemaEntorno;
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe('Configuración general del entorno', () => {
  it('conserva los valores predeterminados de desarrollo', () => {
    const result = esquemaEntorno.parse({ DATABASE_URL: databaseUrl });

    expect(result.NODE_ENV).toBe('development');
    expect(result.PORT).toBe(3000);
    expect(result.FRONTEND_URL).toBe('http://localhost:5173');
  });

  it('permite omitir FRONTEND_URL durante las pruebas', () => {
    const result = esquemaEntorno.parse(validEnvironment);

    expect(result.FRONTEND_URL).toBe('http://localhost:5173');
  });

  it('requiere FRONTEND_URL explícita en producción', () => {
    const result = esquemaEntorno.safeParse({
      ...validEnvironment,
      NODE_ENV: 'production',
    });

    expect(result.success).toBe(false);

    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: ['FRONTEND_URL'] })]),
      );
    }
  });

  it('rechaza HTTP en producción', () => {
    const result = esquemaEntorno.safeParse({
      ...validEnvironment,
      NODE_ENV: 'production',
      FRONTEND_URL: 'http://app.example.com',
    });

    expect(result.success).toBe(false);
  });

  it('acepta HTTPS explícito en producción', () => {
    const result = esquemaEntorno.parse({
      ...validEnvironment,
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://app.example.com',
    });

    expect(result.FRONTEND_URL).toBe('https://app.example.com');
  });

  it.each([
    ['http://localhost:5173/', 'http://localhost:5173'],
    ['https://app.example.com/', 'https://app.example.com'],
    ['https://APP.EXAMPLE.COM:443/', 'https://app.example.com'],
    ['http://localhost:80', 'http://localhost'],
    ['https://app.example.com:8443/', 'https://app.example.com:8443'],
    ['http://127.0.0.1:5173', 'http://127.0.0.1:5173'],
    ['http://[::1]:5173/', 'http://[::1]:5173'],
  ])('normaliza correctamente el origen %s', (value, expected) => {
    const result = esquemaEntorno.parse({
      ...validEnvironment,
      FRONTEND_URL: value,
    });

    expect(result.FRONTEND_URL).toBe(expected);
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['sin protocolo', 'app.example.com'],
    ['protocolo FTP', 'ftp://app.example.com'],
    ['protocolo file', 'file:///directorio'],
    ['protocolo WebSocket', 'wss://app.example.com'],
    ['credenciales', 'https://usuario:clave@app.example.com'],
    ['usuario sin contraseña', 'https://usuario@app.example.com'],
    ['ruta adicional', 'https://app.example.com/aplicacion'],
    ['ruta normalizable', 'https://app.example.com/otra/..'],
    ['parámetros', 'https://app.example.com?modo=test'],
    ['fragmento', 'https://app.example.com#inicio'],
    ['query vacío', 'https://app.example.com?'],
    ['fragmento vacío', 'https://app.example.com#'],
    ['puerto inválido', 'https://app.example.com:70000'],
    ['espacio inicial', ' https://app.example.com'],
    ['espacio final', 'https://app.example.com '],
    ['barra inversa', 'https://app.example.com\\ruta'],
    ['host ausente', 'https://'],
  ])('rechaza FRONTEND_URL con %s', (_description, value) => {
    const result = esquemaEntorno.safeParse({
      ...validEnvironment,
      FRONTEND_URL: value,
    });

    expect(result.success).toBe(false);
  });

  it('rechaza un entorno de ejecución desconocido', () => {
    const result = esquemaEntorno.safeParse({
      ...validEnvironment,
      NODE_ENV: 'staging',
    });

    expect(result.success).toBe(false);
  });

  it.each(['0', '65536', '3000.5', 'incorrecto'])('rechaza el puerto inválido %s', (port) => {
    const result = esquemaEntorno.safeParse({
      ...validEnvironment,
      PORT: port,
    });

    expect(result.success).toBe(false);
  });

  it('convierte un puerto válido a número', () => {
    const result = esquemaEntorno.parse({
      ...validEnvironment,
      PORT: '8080',
    });

    expect(result.PORT).toBe(8080);
  });

  it('no exige configuración de servicios opcionales durante el arranque', () => {
    const result = esquemaEntorno.safeParse({
      DATABASE_URL: databaseUrl,
      FRONTEND_URL: 'https://app.example.com',
      NODE_ENV: 'production',
    });

    expect(result.success).toBe(true);
  });
});

describe('Configuración de PostgreSQL', () => {
  it.each([
    'postgresql://127.0.0.1:5432/studelyx_test',
    'postgres://localhost/studelyx_test',
    'postgresql://test:test@127.0.0.1:5432/studelyx_test',
    'postgresql://test:test@db.example.com:5432/studelyx?sslmode=require',
    'postgresql://test:p%40ss@db.example.com/studelyx?schema=public',
  ])('acepta y conserva una conexión PostgreSQL válida', (value) => {
    const result = esquemaEntorno.parse({
      ...validEnvironment,
      DATABASE_URL: value,
    });

    expect(result.DATABASE_URL).toBe(value);
  });

  it.each([
    ['ausente', undefined],
    ['vacía', ''],
    ['protocolo incorrecto', 'https://localhost/studelyx'],
    ['sin host', 'postgresql:///studelyx'],
    ['sin base', 'postgresql://localhost'],
    ['base vacía', 'postgresql://localhost/'],
    ['base de espacios', 'postgresql://localhost/%20'],
    ['puerto inválido', 'postgresql://localhost:99999/studelyx'],
    ['espacios exteriores', ' postgresql://localhost/studelyx'],
    ['codificación inválida de la base', 'postgresql://localhost/%ZZ'],
  ] as const)('rechaza una conexión PostgreSQL %s', (_description, value) => {
    const result = esquemaEntorno.safeParse({
      ...validEnvironment,
      DATABASE_URL: value,
    });

    expect(result.success).toBe(false);
  });

  it('no incluye credenciales en el mensaje de validación de DATABASE_URL', () => {
    const privateValue = 'credencial-sintetica';

    const result = esquemaEntorno.safeParse({
      ...validEnvironment,
      DATABASE_URL: 'postgresql://usuario:' + privateValue + '@localhost/',
    });

    expect(result.success).toBe(false);

    if (!result.success) {
      const messages = result.error.issues.map((issue) => issue.message);

      expect(JSON.stringify(messages)).not.toContain(privateValue);
    }
  });
});

describe('Independencia de la configuración de servicios', () => {
  it.each([' '.repeat(32), '\t'.repeat(32), '\n'.repeat(32), ' \t\n'.repeat(16)])(
    'rechaza un secreto JWT compuesto únicamente por espacios',
    (secret) => {
      expect(readJwtAccessSecret({ JWT_ACCESS_SECRET: secret })).toBeUndefined();
    },
  );

  it('conserva exactamente los espacios de un secreto JWT válido', () => {
    const secret = ' ' + 'a'.repeat(32) + ' ';

    expect(readJwtAccessSecret({ JWT_ACCESS_SECRET: secret })).toBe(secret);
  });

  it('rechaza la reutilización del secreto del rate limiter para JWT', () => {
    const sharedSecret = '0123456789abcdef'.repeat(4);
    const source = {
      JWT_ACCESS_SECRET: sharedSecret,
      AUTH_RATE_LIMIT_SECRET: sharedSecret,
    };

    expect(readJwtAccessSecret(source)).toBeUndefined();
    expect(readAuthRateLimitSecret(source)).toBe(sharedSecret);
  });

  it('permite secretos válidos e independientes', () => {
    const source = {
      JWT_ACCESS_SECRET: 'a'.repeat(64),
      AUTH_RATE_LIMIT_SECRET: 'b'.repeat(64),
    };

    expect(readJwtAccessSecret(source)).toBe(source.JWT_ACCESS_SECRET);
    expect(readAuthRateLimitSecret(source)).toBe(source.AUTH_RATE_LIMIT_SECRET);
  });

  it('mantiene disponible JWT cuando falta el secreto del rate limiter', () => {
    const source = { JWT_ACCESS_SECRET: 'a'.repeat(32) };

    expect(readJwtAccessSecret(source)).toBe(source.JWT_ACCESS_SECRET);
    expect(readAuthRateLimitSecret(source)).toBeUndefined();
  });

  it('mantiene disponible el rate limiter cuando JWT es inválido', () => {
    const source = {
      JWT_ACCESS_SECRET: ' '.repeat(32),
      AUTH_RATE_LIMIT_SECRET: 'b'.repeat(64),
    };

    expect(readJwtAccessSecret(source)).toBeUndefined();
    expect(readAuthRateLimitSecret(source)).toBe(source.AUTH_RATE_LIMIT_SECRET);
  });

  it('una configuración JWT inválida no afecta a SES ni al saldo inicial', () => {
    const source = {
      JWT_ACCESS_SECRET: 'incorrecto',
      AWS_REGION: 'us-east-1',
      SES_FROM_EMAIL: 'correo@example.com',
      INITIAL_USD_BALANCE: '10',
    };

    expect(readJwtAccessSecret(source)).toBeUndefined();

    expect(readEmailConfig(source)).toEqual({
      AWS_REGION: 'us-east-1',
      SES_FROM_EMAIL: 'correo@example.com',
    });

    expect(readInitialUsdBalance(source)).toBe('10.00');
  });
});
