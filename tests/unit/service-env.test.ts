import { describe, expect, it } from 'vitest';
import { readEmailConfig, readJwtAccessSecret } from '../../src/config/service-env.js';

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
