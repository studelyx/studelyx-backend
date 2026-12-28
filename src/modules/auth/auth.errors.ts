import type { ZodType } from 'zod';

export class AuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

type ValidationDetail = {
  field: string;
  message: string;
};

export class RequestValidationError extends AuthError {
  constructor(public readonly details: ValidationDetail[]) {
    super(400, 'VALIDATION_ERROR', 'Revisa los datos enviados.');

    this.name = 'RequestValidationError';
  }
}

export function unsupportedMediaType(): AuthError {
  return new AuthError(
    415,
    'UNSUPPORTED_MEDIA_TYPE',
    'El tipo de contenido o la codificación de la solicitud no son compatibles.',
  );
}

export function parseRequestBody<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input, {
    error: (issue) => {
      // Los mensajes personalizados de los esquemas tienen prioridad.
      if (issue.code === 'unrecognized_keys') {
        return 'La solicitud contiene propiedades no permitidas.';
      }

      if (issue.code === 'invalid_type') {
        if (!issue.path?.length) {
          return 'El cuerpo de la solicitud debe ser un objeto JSON.';
        }

        if (issue.input === undefined) {
          return 'Este campo es obligatorio.';
        }

        return 'El tipo de dato enviado no es válido.';
      }

      return 'El valor enviado no es válido.';
    },
  });

  if (!result.success) {
    throw new RequestValidationError(
      result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }

  return result.data;
}
