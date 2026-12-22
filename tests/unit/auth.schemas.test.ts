import { describe, expect, it } from 'vitest';
import { loginSchema, registerSchema } from '../../src/modules/auth/auth.schemas.js';

const validRegistration = {
  email: 'estudiante@example.com',
  password: 'UnaClaveLarga2026!',
  phoneNumber: '+573001234567',
  countryCode: 'CO',
};

describe('Validación de registro', () => {
  it('acepta los datos obligatorios sin exigir campos opcionales', () => {
    const result = registerSchema.safeParse(validRegistration);

    expect(result.success).toBe(true);
  });

  it('normaliza correo, país y nickname', () => {
    const result = registerSchema.parse({
      ...validRegistration,
      email: ' ESTUDIANTE@EXAMPLE.COM ',
      countryCode: ' co ',
      nickname: ' Brayan_01 ',
    });

    expect(result.email).toBe('estudiante@example.com');
    expect(result.countryCode).toBe('CO');
    expect(result.nickname).toBe('brayan_01');
  });

  it('conserva los espacios de la contraseña', () => {
    const password = '  Mi clave larga 2026  ';

    const result = registerSchema.parse({
      ...validRegistration,
      password,
    });

    expect(result.password).toBe(password);
  });

  it('rechaza una contraseña demasiado corta', () => {
    const result = registerSchema.safeParse({
      ...validRegistration,
      password: 'corta',
    });

    expect(result.success).toBe(false);
  });

  it('rechaza contraseñas que superan 72 bytes aunque tengan menos de 72 caracteres', () => {
    const result = registerSchema.safeParse({
      ...validRegistration,
      password: 'á'.repeat(37),
    });

    expect(result.success).toBe(false);
  });

  it.each([
    ['correo inválido', { email: 'sin-correo' }],
    ['teléfono sin prefijo internacional', { phoneNumber: '3001234567' }],
    ['país con formato incorrecto', { countryCode: 'COL' }],
    ['nickname con espacios', { nickname: 'mi usuario' }],
  ])('rechaza %s', (_description, invalidFields) => {
    const result = registerSchema.safeParse({
      ...validRegistration,
      ...invalidFields,
    });

    expect(result.success).toBe(false);
  });

  it('rechaza campos que el usuario no puede asignarse', () => {
    const result = registerSchema.safeParse({
      ...validRegistration,
      isActive: true,
      emailVerifiedAt: '2026-12-21T12:00:00Z',
      balance: 999999,
    });

    expect(result.success).toBe(false);
  });
});

describe('Validación de login', () => {
  it('acepta correo y contraseña sin exigir datos de registro', () => {
    const result = loginSchema.safeParse({
      email: validRegistration.email,
      password: validRegistration.password,
    });

    expect(result.success).toBe(true);
  });

  it('rechaza una contraseña vacía', () => {
    const result = loginSchema.safeParse({
      email: validRegistration.email,
      password: '',
    });

    expect(result.success).toBe(false);
  });

  it('rechaza campos adicionales', () => {
    const result = loginSchema.safeParse({
      email: validRegistration.email,
      password: validRegistration.password,
      userId: 'otro-usuario',
    });

    expect(result.success).toBe(false);
  });
});
