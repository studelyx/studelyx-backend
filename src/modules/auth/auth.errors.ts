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

export function parseRequestBody<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);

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
