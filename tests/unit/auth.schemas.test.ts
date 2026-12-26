import { describe, expect, it } from 'vitest';
import {
  emailRequestSchema,
  loginSchema,
  registerSchema,
} from '../../src/modules/auth/auth.schemas.js';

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

describe('Validación internacional del país', () => {
  it.each(['MX', 'ES', 'JP', 'GB', 'AX'])(
    'acepta el código ISO válido %s independientemente de las monedas disponibles',
    (countryCode) => {
      const result = registerSchema.parse({
        ...validRegistration,
        countryCode,
      });

      expect(result.countryCode).toBe(countryCode);
    },
  );

  it.each(['ZZ', 'XX', 'UK', 'XK', 'AA', 'EU', 'ß'])(
    'rechaza el código no incluido en el catálogo ISO oficial: %s',
    (countryCode) => {
      const result = registerSchema.safeParse({
        ...validRegistration,
        countryCode,
      });

      expect(result.success).toBe(false);

      if (!result.success) {
        expect(result.error.issues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              path: ['countryCode'],
            }),
          ]),
        );
      }
    },
  );

  it('permite que el país declarado sea diferente del origen del teléfono', () => {
    const result = registerSchema.parse({
      ...validRegistration,
      countryCode: 'PE',
      phoneNumber: '+573001234567',
    });

    expect(result.countryCode).toBe('PE');
    expect(result.phoneNumber).toBe('+573001234567');
  });
});

describe('Validación estructural del teléfono internacional', () => {
  it.each(['+12345678', '+123456789012345'])(
    'acepta un número dentro de los límites estructurales: %s',
    (phoneNumber) => {
      const result = registerSchema.parse({
        ...validRegistration,
        phoneNumber,
      });

      expect(result.phoneNumber).toBe(phoneNumber);
    },
  );

  it.each(['+0123456789', '+1234567', '+1234567890123456', '+57 300 123 4567', '+57300ABC567'])(
    'rechaza un teléfono con estructura incorrecta: %s',
    (phoneNumber) => {
      const result = registerSchema.safeParse({
        ...validRegistration,
        phoneNumber,
      });

      expect(result.success).toBe(false);

      if (!result.success) {
        expect(result.error.issues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              path: ['phoneNumber'],
            }),
          ]),
        );
      }
    },
  );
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

describe('Validación de solicitudes de correo electrónico', () => {
  it('acepta y normaliza el correo electrónico', () => {
    const result = emailRequestSchema.parse({
      email: ' ESTUDIANTE@EXAMPLE.COM ',
    });

    expect(result).toEqual({
      email: 'estudiante@example.com',
    });
  });

  it.each([
    ['correo ausente', {}],
    ['correo vacío', { email: '' }],
    ['correo inválido', { email: 'sin-correo' }],
    ['correo demasiado largo', { email: `${'a'.repeat(250)}@example.com` }],
    [
      'campos adicionales',
      {
        email: validRegistration.email,
        userId: 'otro-usuario',
      },
    ],
  ])('rechaza %s', (_description, input) => {
    expect(emailRequestSchema.safeParse(input).success).toBe(false);
  });
});
