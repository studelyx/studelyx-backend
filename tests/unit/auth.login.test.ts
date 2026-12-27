import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';

import { AuthError } from '../../src/modules/auth/auth.errors.js';

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  createDummyPasswordHash: vi.fn(),
  verifyPassword: vi.fn(),
  createAuthSession: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  prisma: {
    user: {
      findUnique: mocks.findUser,
    },
  },
}));

vi.mock('../../src/modules/auth/auth.password.js', () => ({
  createDummyPasswordHash: mocks.createDummyPasswordHash,
  verifyPassword: mocks.verifyPassword,
}));

vi.mock('../../src/modules/auth/auth.session.js', () => ({
  createAuthSession: mocks.createAuthSession,
}));

import { loginUser } from '../../src/modules/auth/auth.login.js';

const accessTokens = {
  issue: vi.fn(),
};

const validLoginInput = {
  email: 'estudiante@example.com',
  password: 'UnaClaveLarga2026!',
};

const storedPasswordHash = 'hash-almacenado-de-prueba';
const dummyPasswordHash = 'hash-ficticio-de-prueba';

const publicUser = {
  id: 'user-1',
  publicId: 'public-user-1',
  email: 'estudiante@example.com',
  firstName: 'Estudiante',
  lastName: 'Prueba',
  nickname: 'estudiante_01',
  phoneNumber: '+573001234567',
  countryCode: 'CO',
  emailVerifiedAt: new Date('2026-12-20T12:00:00Z'),
  createdAt: new Date('2026-12-19T12:00:00Z'),
};

const sessionResult = {
  accessToken: 'jwt-de-prueba',
  expiresIn: 900,
  tokenType: 'Bearer' as const,
  refreshToken: 'a'.repeat(64),
  refreshExpiresAt: new Date('2026-12-28T12:00:00Z'),
};

function validLoginUser() {
  return {
    ...publicUser,
    passwordHash: storedPasswordHash,
    isActive: true,
  };
}

describe('Inicio de sesión', () => {
  beforeEach(() => {
    mocks.findUser.mockResolvedValue(validLoginUser());
    mocks.createDummyPasswordHash.mockResolvedValue(dummyPasswordHash);
    mocks.verifyPassword.mockResolvedValue(true);
    mocks.createAuthSession.mockResolvedValue(sessionResult);
  });

  it('crea la sesión utilizando exactamente el hash previamente validado', async () => {
    const result = await loginUser(validLoginInput, accessTokens);

    expect(mocks.findUser).toHaveBeenCalledExactlyOnceWith({
      where: {
        email: validLoginInput.email,
      },
      select: {
        id: true,
        publicId: true,
        email: true,
        firstName: true,
        lastName: true,
        nickname: true,
        phoneNumber: true,
        countryCode: true,
        emailVerifiedAt: true,
        createdAt: true,
        passwordHash: true,
        isActive: true,
      },
    });

    expect(mocks.verifyPassword).toHaveBeenCalledExactlyOnceWith(
      validLoginInput.password,
      storedPasswordHash,
    );

    expect(mocks.createAuthSession).toHaveBeenCalledExactlyOnceWith(
      publicUser.id,
      storedPasswordHash,
      accessTokens,
    );

    const userLookup = mocks.findUser.mock.invocationCallOrder[0];
    const passwordVerification = mocks.verifyPassword.mock.invocationCallOrder[0];
    const sessionCreation = mocks.createAuthSession.mock.invocationCallOrder[0];

    expect(userLookup).toBeLessThan(passwordVerification);
    expect(passwordVerification).toBeLessThan(sessionCreation);

    expect(mocks.createDummyPasswordHash).not.toHaveBeenCalled();
    expect(accessTokens.issue).not.toHaveBeenCalled();

    expect(result).toEqual({
      user: publicUser,
      ...sessionResult,
    });

    expect(result.user).not.toHaveProperty('passwordHash');
    expect(result.user).not.toHaveProperty('isActive');
    expect(result.user).not.toHaveProperty('password');

    expect(JSON.stringify(result)).not.toContain(storedPasswordHash);
    expect(JSON.stringify(result)).not.toContain(validLoginInput.password);
  });

  it('espera a que termine la comparación de contraseña antes de crear la sesión', async () => {
    let finishVerification!: (matches: boolean) => void;
    let notifyVerificationStarted!: () => void;

    const verificationStarted = new Promise<void>((resolve) => {
      notifyVerificationStarted = resolve;
    });

    const verificationResult = new Promise<boolean>((resolve) => {
      finishVerification = resolve;
    });

    mocks.verifyPassword.mockImplementationOnce(() => {
      notifyVerificationStarted();

      return verificationResult;
    });

    const login = loginUser(validLoginInput, accessTokens);

    await verificationStarted;

    expect(mocks.verifyPassword).toHaveBeenCalledTimes(1);
    expect(mocks.createAuthSession).not.toHaveBeenCalled();

    finishVerification(true);

    await expect(login).resolves.toEqual({
      user: publicUser,
      ...sessionResult,
    });

    expect(mocks.createAuthSession).toHaveBeenCalledExactlyOnceWith(
      publicUser.id,
      storedPasswordHash,
      accessTokens,
    );
  });

  it('normaliza el correo y entrega la contraseña en NFC con sus espacios', async () => {
    const password = ' Cafe\u0301 de prueba ';

    await loginUser(
      {
        email: ' ESTUDIANTE@EXAMPLE.COM ',
        password,
      },
      accessTokens,
    );

    expect(mocks.findUser).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          email: 'estudiante@example.com',
        },
      }),
    );

    expect(mocks.verifyPassword).toHaveBeenCalledExactlyOnceWith(
      password.normalize('NFC'),
      storedPasswordHash,
    );

    expect(mocks.createAuthSession).toHaveBeenCalledExactlyOnceWith(
      publicUser.id,
      storedPasswordHash,
      accessTokens,
    );
  });

  it('rechaza una contraseña histórica corta antes de buscar la cuenta', async () => {
    await expect(
      loginUser({ ...validLoginInput, password: 'abc123' }, accessTokens),
    ).rejects.toBeInstanceOf(ZodError);
    expect(mocks.findUser).not.toHaveBeenCalled();
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.createAuthSession).not.toHaveBeenCalled();
  });

  it('comparte la inicialización ficticia concurrente y reutiliza la huella', async () => {
    vi.resetModules();
    const { loginUser: login } = await import('../../src/modules/auth/auth.login.js');
    mocks.findUser.mockResolvedValue(null);
    let resolveHash!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      resolveHash = resolve;
    });
    mocks.createDummyPasswordHash.mockReturnValueOnce(pending);

    const attempt = () =>
      expect(login(validLoginInput, accessTokens)).rejects.toMatchObject({
        code: 'INVALID_CREDENTIALS',
      });
    const concurrent = Promise.all([attempt(), attempt()]);
    await Promise.resolve();
    resolveHash(dummyPasswordHash);
    await concurrent;
    expect(mocks.createDummyPasswordHash).toHaveBeenCalledTimes(1);
    await attempt();
    expect(mocks.createDummyPasswordHash).toHaveBeenCalledTimes(1);
    expect(mocks.verifyPassword).toHaveBeenCalledTimes(3);
    expect(mocks.createAuthSession).not.toHaveBeenCalled();
  });

  it('permite reintentar la inicialización ficticia después de un fallo', async () => {
    vi.resetModules();
    const { loginUser: login } = await import('../../src/modules/auth/auth.login.js');
    mocks.findUser.mockResolvedValue(null);
    const error = new Error('Fallo de inicialización simulado');
    mocks.createDummyPasswordHash.mockRejectedValueOnce(error);
    await expect(login(validLoginInput, accessTokens)).rejects.toBe(error);
    await expect(login(validLoginInput, accessTokens)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(mocks.createDummyPasswordHash).toHaveBeenCalledTimes(2);
    expect(mocks.verifyPassword).toHaveBeenCalledExactlyOnceWith(
      validLoginInput.password,
      dummyPasswordHash,
    );
    expect(mocks.createAuthSession).not.toHaveBeenCalled();
  });

  it('rechaza datos inválidos antes de consultar la cuenta', async () => {
    await expect(
      loginUser(
        {
          email: validLoginInput.email,
          password: '',
        },
        accessTokens,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    expect(mocks.findUser).not.toHaveBeenCalled();
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.createAuthSession).not.toHaveBeenCalled();
  });

  it('rechaza una contraseña incorrecta sin crear una sesión', async () => {
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'El correo o la contraseña no son correctos.',
    });

    expect(mocks.verifyPassword).toHaveBeenCalledExactlyOnceWith(
      validLoginInput.password,
      storedPasswordHash,
    );

    expect(mocks.createAuthSession).not.toHaveBeenCalled();
    expect(accessTokens.issue).not.toHaveBeenCalled();
  });

  it('realiza una comparación ficticia cuando el usuario no existe', async () => {
    mocks.findUser.mockResolvedValue(null);
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'El correo o la contraseña no son correctos.',
    });

    expect(mocks.verifyPassword).toHaveBeenCalledExactlyOnceWith(
      validLoginInput.password,
      dummyPasswordHash,
    );

    expect(mocks.createAuthSession).not.toHaveBeenCalled();
    expect(accessTokens.issue).not.toHaveBeenCalled();
  });

  it('rechaza una cuenta sin contraseña local incluso si la comparación ficticia coincide', async () => {
    mocks.findUser.mockResolvedValue({
      ...validLoginUser(),
      passwordHash: null,
    });

    mocks.verifyPassword.mockResolvedValue(true);

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'El correo o la contraseña no son correctos.',
    });

    expect(mocks.verifyPassword).toHaveBeenCalledExactlyOnceWith(
      validLoginInput.password,
      dummyPasswordHash,
    );

    expect(mocks.createAuthSession).not.toHaveBeenCalled();
    expect(accessTokens.issue).not.toHaveBeenCalled();
  });

  it('rechaza una cuenta inactiva después de comprobar la contraseña', async () => {
    mocks.findUser.mockResolvedValue({
      ...validLoginUser(),
      isActive: false,
    });

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toMatchObject({
      status: 403,
      code: 'ACCOUNT_DISABLED',
    });

    expect(mocks.verifyPassword).toHaveBeenCalledTimes(1);
    expect(mocks.createAuthSession).not.toHaveBeenCalled();
    expect(accessTokens.issue).not.toHaveBeenCalled();
  });

  it('rechaza una cuenta con correo pendiente después de comprobar la contraseña', async () => {
    mocks.findUser.mockResolvedValue({
      ...validLoginUser(),
      emailVerifiedAt: null,
    });

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toMatchObject({
      status: 403,
      code: 'EMAIL_NOT_VERIFIED',
    });

    expect(mocks.verifyPassword).toHaveBeenCalledTimes(1);
    expect(mocks.createAuthSession).not.toHaveBeenCalled();
    expect(accessTokens.issue).not.toHaveBeenCalled();
  });

  it('evita revelar el estado de una cuenta cuando la contraseña es incorrecta', async () => {
    mocks.findUser.mockResolvedValue({
      ...validLoginUser(),
      isActive: false,
      emailVerifiedAt: null,
    });

    mocks.verifyPassword.mockResolvedValue(false);

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
    });

    expect(mocks.createAuthSession).not.toHaveBeenCalled();
    expect(accessTokens.issue).not.toHaveBeenCalled();
  });

  it('propaga el rechazo de credenciales obsoletas detectado al crear la sesión', async () => {
    const error = new AuthError(
      401,
      'INVALID_CREDENTIALS',
      'El correo o la contraseña no son correctos.',
    );

    mocks.createAuthSession.mockRejectedValue(error);

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toBe(error);

    expect(mocks.verifyPassword).toHaveBeenCalledExactlyOnceWith(
      validLoginInput.password,
      storedPasswordHash,
    );

    expect(mocks.createAuthSession).toHaveBeenCalledExactlyOnceWith(
      publicUser.id,
      storedPasswordHash,
      accessTokens,
    );

    expect(mocks.findUser).toHaveBeenCalledTimes(1);
    expect(accessTokens.issue).not.toHaveBeenCalled();

    expect(error.message).not.toContain(storedPasswordHash);
    expect(error.message).not.toContain(validLoginInput.password);
  });

  it('propaga un fallo de consulta sin comparar contraseñas ni crear sesiones', async () => {
    const error = new Error('Error simulado al consultar el usuario');

    mocks.findUser.mockRejectedValue(error);

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toBe(error);

    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.createAuthSession).not.toHaveBeenCalled();
    expect(accessTokens.issue).not.toHaveBeenCalled();
  });

  it('propaga un fallo de comparación sin intentar crear la sesión', async () => {
    const error = new Error('Error simulado durante la comparación');

    mocks.verifyPassword.mockRejectedValue(error);

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toBe(error);

    expect(mocks.createAuthSession).not.toHaveBeenCalled();
    expect(accessTokens.issue).not.toHaveBeenCalled();
  });

  it('propaga un fallo de creación de sesión sin reintentar la autenticación', async () => {
    const error = new Error('Error simulado al crear la sesión');

    mocks.createAuthSession.mockRejectedValue(error);

    await expect(loginUser(validLoginInput, accessTokens)).rejects.toBe(error);

    expect(mocks.findUser).toHaveBeenCalledTimes(1);
    expect(mocks.verifyPassword).toHaveBeenCalledTimes(1);
    expect(mocks.createAuthSession).toHaveBeenCalledTimes(1);
    expect(accessTokens.issue).not.toHaveBeenCalled();
  });
});
