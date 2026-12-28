import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  emailRequestSchema,
  loginSchema,
  passwordSchema,
  registerSchema,
  resetPasswordSchema,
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

  it('acepta caracteres multibyte que superan 72 bytes', () => {
    const result = registerSchema.safeParse({
      ...validRegistration,
      password: 'á'.repeat(37),
    });

    expect(result.success).toBe(true);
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

  it('utiliza el esquema compartido de nuevas contraseñas', () => {
    expect(registerSchema.shape.password).toBe(passwordSchema);
  });

  it('rechaza una contraseña de exactamente 14 caracteres', () => {
    const result = registerSchema.safeParse({
      ...validRegistration,
      password: 'a'.repeat(14),
    });

    expect(result.success).toBe(false);

    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['password'],
            message: 'La contraseña debe tener al menos 15 caracteres.',
          }),
        ]),
      );
    }
  });

  it.each([15, 16, 127, 128])('acepta una contraseña de %i caracteres', (length) => {
    const password = 'abecedarioazul'.padEnd(length, 'z');

    const result = registerSchema.parse({
      ...validRegistration,
      password,
    });

    expect(result.password).toBe(password);
  });
});

describe('Política compartida de nuevas contraseñas', () => {
  it('rechaza una contraseña vacía', () => {
    expect(passwordSchema.safeParse('').success).toBe(false);
  });

  it('rechaza 8 emojis aunque ocupen 16 unidades UTF-16', () => {
    const password = '😀'.repeat(8);
    expect(password.length).toBe(16);
    expect(passwordSchema.safeParse(password).success).toBe(false);
  });

  it('rechaza exactamente 14 puntos de código Unicode', () => {
    expect(passwordSchema.safeParse('😀'.repeat(14)).success).toBe(false);
  });

  it('acepta exactamente 15 puntos de código Unicode', () => {
    const password = '😀'.repeat(15);
    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('acepta una combinación de 15 caracteres ASCII y Unicode', () => {
    const password = 'Ab1!áñ😀界abcdefg';
    expect(Array.from(password)).toHaveLength(15);
    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('acepta exactamente 72 bytes ASCII', () => {
    const password = 'a'.repeat(72);

    expect(Buffer.byteLength(password, 'utf8')).toBe(72);
    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('acepta 73 bytes ASCII', () => {
    const password = 'b'.repeat(73);
    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('acepta exactamente 72 bytes UTF-8 con caracteres multibyte', () => {
    const password = 'á'.repeat(36);

    expect(Buffer.byteLength(password, 'utf8')).toBe(72);
    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('acepta exactamente 73 bytes UTF-8 con caracteres multibyte', () => {
    const password = `${'á'.repeat(36)}a`;

    expect(Buffer.byteLength(password, 'utf8')).toBe(73);
    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('acepta exactamente 72 bytes UTF-8 con emojis', () => {
    const password = '😀'.repeat(18);

    expect(Buffer.byteLength(password, 'utf8')).toBe(72);
    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('acepta emojis que superan 72 bytes', () => {
    const password = '😀'.repeat(19);

    expect(Buffer.byteLength(password, 'utf8')).toBe(76);
    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('conserva los espacios iniciales y finales como parte de la contraseña', () => {
    const password = '  frase  con espacios  ';
    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('conserva las mayúsculas y minúsculas originales', () => {
    const password = 'AbCdEfGhAbCdEfGh';

    expect(passwordSchema.parse(password)).toBe(password);
  });

  it('devuelve la representación NFC', () => {
    const password = 'Cafe\u0301 en la terraza';
    expect(passwordSchema.parse(password)).toBe('Café en la terraza');
  });

  it.each(['\ud800', '\udfff', '\udc00\ud800'])(
    'rechaza Unicode malformado en ambos esquemas (caso %#)',
    (invalid) => {
      const password = validRegistration.password + invalid;
      expect(passwordSchema.safeParse(password).success).toBe(false);
      expect(loginSchema.shape.password.safeParse(password).success).toBe(false);
    },
  );

  it('rechaza 15 puntos que se reducen a 14 en NFC', () => {
    const password = 'x'.repeat(13) + 'e\u0301';
    expect(passwordSchema.safeParse(password).success).toBe(false);
    expect(loginSchema.shape.password.safeParse(password).success).toBe(false);
  });

  it('acepta 129 puntos que se reducen a 128 en NFC', () => {
    const password = 'x'.repeat(127) + 'e\u0301';
    expect(passwordSchema.parse(password)).toBe(password.normalize('NFC'));
    expect(loginSchema.shape.password.parse(password)).toBe(password.normalize('NFC'));
  });

  it.each(['x', '😀'])('rechaza 129 puntos de código de %s', (character) => {
    expect(passwordSchema.safeParse(character.repeat(129)).success).toBe(false);
    expect(loginSchema.shape.password.safeParse(character.repeat(129)).success).toBe(false);
  });

  it.each(['StudelyxWallet', 'studelyxwallet'])(
    'excluye las combinaciones completas de %s solo al establecer contraseñas',
    (base) => {
      for (const suffix of ['123', '1234', '2026', '2027']) {
        const password = base + suffix;
        expect(passwordSchema.safeParse(password).success).toBe(false);
        expect(loginSchema.shape.password.parse(password)).toBe(password);
      }
    },
  );

  it.each([' StudelyxWallet123', 'StudelyxWallet123 ', 'STUDELYXWALLET123', 'xStudelyxWallet123x'])(
    'conserva la coincidencia exacta de la lista en el caso %#',
    (password) => {
      expect(passwordSchema.parse(password)).toBe(password);
    },
  );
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

  it.each([1, 7, 8, 11, 12])('rechaza contraseñas históricas de %i caracteres', (length) => {
    expect(loginSchema.shape.password.safeParse('a'.repeat(length)).success).toBe(false);
  });

  it('conserva los espacios de la contraseña durante el login', () => {
    const password = ' Clave de prueba ';

    const result = loginSchema.parse({
      email: validRegistration.email,
      password,
    });

    expect(result.password).toBe(password);
  });

  it('acepta una contraseña de exactamente 72 bytes UTF-8 durante el login', () => {
    const password = 'á'.repeat(36);

    expect(Buffer.byteLength(password, 'utf8')).toBe(72);

    const result = loginSchema.parse({
      email: validRegistration.email,
      password,
    });

    expect(result.password).toBe(password);
  });

  it('acepta una contraseña de 73 bytes UTF-8 durante el login', () => {
    const password = `${'á'.repeat(36)}a`;

    expect(Buffer.byteLength(password, 'utf8')).toBe(73);

    const result = loginSchema.safeParse({
      email: validRegistration.email,
      password,
    });

    expect(result.success).toBe(true);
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

describe('Validación del restablecimiento de contraseña', () => {
  const token = 'a'.repeat(64);
  const newPassword = 'NuevaClave2026!';

  it('utiliza la política compartida de nuevas contraseñas', () => {
    expect(resetPasswordSchema.shape.newPassword).toBe(passwordSchema);
  });

  it('acepta exclusivamente el token y la nueva contraseña', () => {
    const input = {
      token,
      newPassword,
    };

    expect(resetPasswordSchema.parse(input)).toEqual(input);
  });

  it.each([
    ['15 caracteres', 'NuevaClave2026!'],
    ['128 puntos de código Unicode', '😀'.repeat(128)],
    ['72 bytes UTF-8', 'á'.repeat(36)],
    ['espacios iniciales y finales', ' frase de prueba '],
    ['Unicode sin normalizar', 'Cafe\u0301 en la terraza'],
  ] as const)('devuelve en NFC una contraseña con %s', (_scenario, password) => {
    const result = resetPasswordSchema.parse({
      token,
      newPassword: password,
    });

    expect(result.newPassword).toBe(password.normalize('NFC'));
    expect(result.token).toBe(token);
  });

  it.each([
    ['cuerpo vacío', {}],
    ['token ausente', { newPassword }],
    ['token nulo', { token: null, newPassword }],
    ['token numérico', { token: 123, newPassword }],
    ['token como objeto', { token: {}, newPassword }],
    ['contraseña ausente', { token }],
    ['contraseña nula', { token, newPassword: null }],
    ['contraseña numérica', { token, newPassword: 123 }],
    ['contraseña vacía', { token, newPassword: '' }],
    ['contraseña corta', { token, newPassword: 'a'.repeat(14) }],
    ['contraseña Unicode corta', { token, newPassword: '😀'.repeat(14) }],
    ['contraseña de 129 puntos', { token, newPassword: '😀'.repeat(129) }],
    ['identificador adicional', { token, newPassword, userId: 'otro-usuario' }],
    ['correo adicional', { token, newPassword, email: 'otro@example.com' }],
  ] as const)('rechaza %s', (_scenario, input) => {
    expect(resetPasswordSchema.safeParse(input).success).toBe(false);
  });

  it.each([
    ['vacío', ''],
    ['demasiado corto', 'a'.repeat(63)],
    ['demasiado largo', 'a'.repeat(65)],
    ['en mayúsculas', 'A'.repeat(64)],
    ['no hexadecimal', 'g'.repeat(64)],
    ['con espacios', ` ${token} `],
  ] as const)('conserva el token textual %s para que lo valide el servicio', (_scenario, input) => {
    const result = resetPasswordSchema.parse({
      token: input,
      newPassword,
    });

    expect(result.token).toBe(input);
    expect(result.newPassword).toBe(newPassword);
  });
});
