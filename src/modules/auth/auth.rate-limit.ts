import { Buffer } from 'node:buffer';
import { createHmac } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { readAuthRateLimitSecret } from '../../config/service-env.js';
import { AuthError } from './auth.errors.js';

const AUTH_RATE_LIMIT_POLICIES = {
  chatUser: {
    limit: 10,
    windowSeconds: 60,
    identifierCount: 1,
  },
  loginIp: {
    limit: 100,
    windowSeconds: 900,
    identifierCount: 1,
  },
  loginEmailIp: {
    limit: 10,
    windowSeconds: 900,
    identifierCount: 2,
  },
  loginEmail: {
    limit: 40,
    windowSeconds: 900,
    identifierCount: 1,
  },
  registerIp: {
    limit: 20,
    windowSeconds: 900,
    identifierCount: 1,
  },
  verifyEmailIp: {
    limit: 30,
    windowSeconds: 900,
    identifierCount: 1,
  },
  refreshIp: {
    limit: 100,
    windowSeconds: 900,
    identifierCount: 1,
  },
  logoutIp: {
    limit: 100,
    windowSeconds: 900,
    identifierCount: 1,
  },
  resendVerificationIp: {
    limit: 20,
    windowSeconds: 900,
    identifierCount: 1,
  },
  resendVerificationEmail: {
    limit: 3,
    windowSeconds: 900,
    identifierCount: 1,
  },
  forgotPasswordIp: {
    limit: 20,
    windowSeconds: 900,
    identifierCount: 1,
  },
  forgotPasswordEmail: {
    limit: 3,
    windowSeconds: 900,
    identifierCount: 1,
  },
  resetPasswordIp: {
    limit: 20,
    windowSeconds: 900,
    identifierCount: 1,
  },
} as const;

export type AuthRateLimitPolicy = keyof typeof AUTH_RATE_LIMIT_POLICIES;

export type AuthRateLimitResult =
  | {
      allowed: true;
    }
  | {
      allowed: false;
      retryAfterSeconds: number;
    };

type AuthRateLimitCounter = {
  attempts: number;
  retryAfterSeconds: number;
};

function rateLimitUnavailable(): AuthError {
  return new AuthError(
    503,
    'SERVICE_UNAVAILABLE',
    'El servicio de autenticación no está disponible temporalmente.',
  );
}

function createRateLimitKey(
  secret: string,
  policyName: AuthRateLimitPolicy,
  identifiers: readonly string[],
): string {
  const payload = JSON.stringify(['v1', policyName, ...identifiers]);

  return createHmac('sha256', Buffer.from(secret, 'hex')).update(payload).digest('hex');
}

export async function consumeAuthRateLimit(
  policyName: AuthRateLimitPolicy,
  identifiers: readonly string[],
): Promise<AuthRateLimitResult> {
  const policy = AUTH_RATE_LIMIT_POLICIES[policyName];
  const secret = readAuthRateLimitSecret();

  if (!policy || !secret) {
    throw rateLimitUnavailable();
  }

  if (
    identifiers.length !== policy.identifierCount ||
    identifiers.some((identifier) => identifier.length === 0)
  ) {
    throw rateLimitUnavailable();
  }

  const keyHash = createRateLimitKey(secret, policyName, identifiers);

  try {
    const rows = await prisma.$queryRaw<AuthRateLimitCounter[]>`
      INSERT INTO "public"."AuthRateLimit" AS counter (
        "keyHash",
        "attempts",
        "expiresAt"
      )
      VALUES (
        ${keyHash},
        1,
        statement_timestamp() + make_interval(secs => ${policy.windowSeconds}::double precision)
      )
      ON CONFLICT ("keyHash")
      DO UPDATE SET
        "attempts" = CASE
          WHEN counter."expiresAt" <= statement_timestamp()
            THEN 1
          ELSE LEAST(counter."attempts", ${policy.limit}::integer) + 1
        END,
        "expiresAt" = CASE
          WHEN counter."expiresAt" <= statement_timestamp()
            THEN EXCLUDED."expiresAt"
          ELSE counter."expiresAt"
        END
      RETURNING
        counter."attempts",
        GREATEST(
          1,
          CEIL(
            EXTRACT(EPOCH FROM (counter."expiresAt" - clock_timestamp()))
          )::integer
        ) AS "retryAfterSeconds"
    `;

    const [counter] = rows;

    if (
      rows.length !== 1 ||
      !counter ||
      !Number.isInteger(counter.attempts) ||
      counter.attempts < 1 ||
      counter.attempts > policy.limit + 1 ||
      !Number.isInteger(counter.retryAfterSeconds) ||
      counter.retryAfterSeconds < 1
    ) {
      throw rateLimitUnavailable();
    }

    if (counter.attempts <= policy.limit) {
      return {
        allowed: true,
      };
    }

    return {
      allowed: false,
      retryAfterSeconds: counter.retryAfterSeconds,
    };
  } catch {
    throw rateLimitUnavailable();
  }
}
