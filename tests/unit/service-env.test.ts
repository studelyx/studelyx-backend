import { describe, expect, it } from 'vitest';
import {
  readAuthRateLimitSecret,
  readEmailConfig,
  readInitialUsdBalance,
  readJwtAccessSecret,
} from '../../src/config/service-env.js';

describe('Configuración del secreto JWT', () => {
  it('rechaza un secreto ausente o vacío', () => {
    expect(readJwtAccessSecret({})).toBeUndefined();

    expect(
      readJwtAccessSecret({
        JWT_ACCESS_SECRET: '',
      }),
    ).toBeUndefined();
  });

  it('rechaza un secreto inferior a 32 bytes', () => {
    expect(
      readJwtAccessSecret({
        JWT_ACCESS_SECRET: 'a'.repeat(31),
      }),
    ).toBeUndefined();
  });

  it('acepta un secreto de 32 bytes sin modificarlo', () => {
    const secret = 'a'.repeat(32);

    expect(
      readJwtAccessSecret({
        JWT_ACCESS_SECRET: secret,
      }),
    ).toBe(secret);
  });

  it('valida la longitud en bytes UTF-8 y no solo en caracteres', () => {
    const validSecret = 'á'.repeat(16);
    const invalidSecret = 'á'.repeat(15);

    expect(
      readJwtAccessSecret({
        JWT_ACCESS_SECRET: validSecret,
      }),
    ).toBe(validSecret);

    expect(
      readJwtAccessSecret({
        JWT_ACCESS_SECRET: invalidSecret,
      }),
    ).toBeUndefined();
  });
});

describe('Configuración del secreto de rate limiting', () => {
  it('rechaza un secreto ausente o vacío', () => {
    expect(readAuthRateLimitSecret({})).toBeUndefined();

    expect(
      readAuthRateLimitSecret({
        AUTH_RATE_LIMIT_SECRET: '',
      }),
    ).toBeUndefined();
  });

  it('rechaza secretos que no contienen exactamente 64 caracteres', () => {
    const invalidSecrets = ['a'.repeat(63), 'a'.repeat(65)];

    for (const secret of invalidSecrets) {
      expect(
        readAuthRateLimitSecret({
          AUTH_RATE_LIMIT_SECRET: secret,
        }),
      ).toBeUndefined();
    }
  });

  it('rechaza caracteres no hexadecimales o letras mayúsculas', () => {
    const invalidSecrets = ['g'.repeat(64), 'A'.repeat(64)];

    for (const secret of invalidSecrets) {
      expect(
        readAuthRateLimitSecret({
          AUTH_RATE_LIMIT_SECRET: secret,
        }),
      ).toBeUndefined();
    }
  });

  it('rechaza secretos con espacios o saltos de línea', () => {
    const validFormat = 'a'.repeat(64);
    const invalidSecrets = [` ${validFormat}`, `${validFormat} `, `${validFormat}\n`];

    for (const secret of invalidSecrets) {
      expect(
        readAuthRateLimitSecret({
          AUTH_RATE_LIMIT_SECRET: secret,
        }),
      ).toBeUndefined();
    }
  });

  it('acepta un secreto hexadecimal válido sin modificarlo', () => {
    const secret = '0123456789abcdef'.repeat(4);

    expect(
      readAuthRateLimitSecret({
        AUTH_RATE_LIMIT_SECRET: secret,
      }),
    ).toBe(secret);
  });
});

describe('Configuración de AWS SES', () => {
  it('acepta y normaliza una configuración válida sin exigir claves AWS', () => {
    expect(
      readEmailConfig({
        AWS_REGION: ' us-east-2 ',
        SES_FROM_EMAIL: ' estudiante@example.com ',
      }),
    ).toEqual({
      AWS_REGION: 'us-east-2',
      SES_FROM_EMAIL: 'estudiante@example.com',
    });
  });

  it('rechaza una región ausente o vacía', () => {
    expect(
      readEmailConfig({
        SES_FROM_EMAIL: 'estudiante@example.com',
      }),
    ).toBeUndefined();

    expect(
      readEmailConfig({
        AWS_REGION: '   ',
        SES_FROM_EMAIL: 'estudiante@example.com',
      }),
    ).toBeUndefined();
  });

  it('rechaza un correo remitente ausente', () => {
    expect(
      readEmailConfig({
        AWS_REGION: 'us-east-2',
      }),
    ).toBeUndefined();
  });

  it('rechaza un correo remitente inválido', () => {
    expect(
      readEmailConfig({
        AWS_REGION: 'us-east-2',
        SES_FROM_EMAIL: 'correo-invalido',
      }),
    ).toBeUndefined();
  });
});

describe('Configuración del saldo inicial USD', () => {
  it('rechaza la ausencia de configuración sin asignar un importe predeterminado', () => {
    expect(readInitialUsdBalance({})).toBeUndefined();
  });

  it('normaliza importes válidos a dos posiciones decimales', () => {
    const validAmounts = [
      ['150', '150.00'],
      ['250.5', '250.50'],
      ['75.25', '75.25'],
      ['00150.00', '150.00'],
      [' 125.5 ', '125.50'],
    ];

    for (const [input, expected] of validAmounts) {
      expect(
        readInitialUsdBalance({
          INITIAL_USD_BALANCE: input,
        }),
      ).toBe(expected);
    }
  });

  it('permite configurar un saldo inicial de cero', () => {
    expect(
      readInitialUsdBalance({
        INITIAL_USD_BALANCE: '0',
      }),
    ).toBe('0.00');
  });

  it('acepta el límite de doce dígitos enteros y dos decimales', () => {
    expect(
      readInitialUsdBalance({
        INITIAL_USD_BALANCE: '999999999999.99',
      }),
    ).toBe('999999999999.99');
  });

  it('rechaza valores inválidos sin asignar un importe alternativo', () => {
    const invalidAmounts = [
      '',
      ' ',
      '-100',
      '+100',
      '100.123',
      '100,50',
      '1e3',
      'NaN',
      'Infinity',
      '1000000000000',
    ];

    for (const amount of invalidAmounts) {
      expect(
        readInitialUsdBalance({
          INITIAL_USD_BALANCE: amount,
        }),
      ).toBeUndefined();
    }
  });
});
