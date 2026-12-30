import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const runId = randomUUID().replaceAll('-', '').slice(0, 16);
const euroName = 'Prueba EUR ' + runId;
const database = 'studelyx_wallet_test';
const role = 'studelyx_wallet_test_user';
const codes = 'ARS,COP,PEN,USD';
const paths = ['/api/wallet', '/api/currencies'];

const migrations = [
  '20261218021533_init',
  '20261219040000_add_transaction_enums',
  '20261219050000_wallet_features_and_integrity',
  '20261221160000_auth_sessions_and_password_reset',
  '20261224200000_add_auth_rate_limit',
];

const tables = [
  'AuthRateLimit',
  'AuthRefreshToken',
  'AuthSession',
  'Balance',
  'Currency',
  'EmailVerificationToken',
  'ExchangeRate',
  'Notification',
  'OAuthAccount',
  'PasswordResetToken',
  'Transaction',
  'TransferRequest',
  'User',
  'Wallet',
  '_prisma_migrations',
];

let prisma;
let Prisma;
let initial;
let originals;
let checks = 0;
let stage = 'Preparación';
let result = 'NO EJECUTADA';
let cleanup = 'NO REQUERIDA';
let failed = false;
let euroAttempted = false;

const fixtures = [];
const touched = new Set();

const sha = (value) => createHash('sha256').update(value).digest('hex');
const lf = (text) => text.replaceAll('\r\n', '\n');

class Failure extends Error {}

function check(ok, label) {
  if (!ok) throw new Failure(label);

  console.log(`OK ${++checks}: ${label}`);
}

// Comprueba las migraciones locales sin conectarse a PostgreSQL.
function inspectFiles() {
  const folders = readdirSync(root + 'prisma/migrations', {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  check(folders.join() === migrations.join(), 'Cinco directorios de migración previstos');

  return migrations.map((name) => {
    const path = 'prisma/migrations/' + name + '/migration.sql';

    const source = lf(readFileSync(root + path, 'utf8'));

    const git = execFileSync('git', ['show', 'HEAD:' + path], {
      cwd: root,
      encoding: 'utf8',
    });

    check(source.length > 0 && source === lf(git), 'SQL coincide con Git ' + name);

    return [sha(source), sha(source.replaceAll('\n', '\r\n'))];
  });
}

// Prepara un entorno exclusivo para el proceso de pruebas.
function configure() {
  const password = process.env.WALLET_TEST_PASSWORD;

  check(process.env.NODE_ENV === 'test', 'Modo test explícito');

  check(/^[a-f0-9]{64}$/.test(password ?? ''), 'Credencial temporal en formato hexadecimal');

  for (const key of Object.keys(process.env)) {
    if (/^(PG|AWS_|DOTENV_|SES_|JWT_|AUTH_|DATABASE_URL$|DIRECT_URL$|WALLET_TEST_)/i.test(key)) {
      delete process.env[key];
    }
  }

  const url = `postgresql://${role}:${password}@127.0.0.1:55432/${database}`;

  const emptyPath = root + '.env.wallet-absent-' + runId;

  check(!existsSync(emptyPath), 'Ruta aislada de dotenv sin archivo');

  Object.assign(process.env, {
    DOTENV_CONFIG_PATH: emptyPath,
    DOTENV_CONFIG_QUIET: 'true',
    DATABASE_URL: url,
    DIRECT_URL: url,
    FRONTEND_URL: 'http://localhost:5173',
    PORT: '3000',
    TZ: 'UTC',
    INITIAL_USD_BALANCE: '100.00',
    JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
    AUTH_RATE_LIMIT_SECRET: randomBytes(32).toString('hex'),
    AWS_EC2_METADATA_DISABLED: 'true',
  });

  return url;
}

// Verifica el destino físico antes de realizar modificaciones.
async function verifyDatabase(hashes) {
  const [db] = await prisma.$queryRaw`
    SELECT
      current_database() AS db,
      current_user::text AS actor,
      host(inet_server_addr()) AS ip,
      inet_server_port() AS port,
      current_setting('TimeZone') AS tz,
      current_schema()::text AS schema_name,
      pg_is_in_recovery() AS recovery,
      rolsuper AS admin
    FROM pg_catalog.pg_roles
    WHERE rolname = current_user
  `;

  check(
    db.db === database &&
      db.actor === role &&
      db.ip === '127.0.0.1' &&
      db.port === 55432 &&
      db.tz === 'UTC' &&
      db.schema_name === 'public' &&
      db.recovery === false &&
      db.admin === false,
    'Base local, rol sin superusuario, puerto, esquema y UTC',
  );

  const rows = await prisma.$queryRaw`
    SELECT tablename::text AS name
    FROM pg_catalog.pg_tables
    WHERE schemaname = 'public'
  `;

  check(
    rows
      .map((row) => row.name)
      .sort()
      .join() === tables.join(),
    'Inventario de 15 tablas',
  );

  const history = await prisma.$queryRaw`
    SELECT
      migration_name AS name,
      checksum,
      finished_at IS NOT NULL AS done,
      rolled_back_at IS NULL AS valid,
      applied_steps_count AS steps
    FROM public."_prisma_migrations"
    ORDER BY migration_name
  `;

  check(history.length === migrations.length, 'Cinco registros de migración');

  history.forEach((row, i) => {
    check(
      row.name === migrations[i] &&
        row.done &&
        row.valid &&
        row.steps > 0 &&
        hashes[i].includes(row.checksum),
      'Historial y checksum ' + migrations[i],
    );
  });
}

// Calcula huellas sobre el contenido de las tablas autorizadas.
async function snapshot(clean = false) {
  const hashes = [];

  for (const table of tables) {
    // Solo identificadores de la lista fija.
    const [row] = await prisma.$queryRaw(Prisma.sql`
      SELECT
        count(*)::int AS n,
        COALESCE(
          jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),
          '[]'::jsonb
        )::text AS content
      FROM ${Prisma.raw(`"public"."${table}"`)} AS t
    `);

    if (clean) {
      const expected = table === 'Currency' ? 4 : table === '_prisma_migrations' ? 5 : 0;

      if (row.n !== expected) {
        throw new Failure('Inventario inicial inesperado en ' + table);
      }
    }

    hashes.push(sha(row.content));
  }

  return hashes.join(',');
}

// Detecta otros clientes conectados antes de crear datos.
async function exclusive() {
  const others = await prisma.$queryRaw`
    SELECT 1 AS present
    FROM pg_catalog.pg_stat_activity
    WHERE datname = current_database()
      AND pid <> pg_backend_pid()
      AND (backend_type = 'client backend' OR backend_type IS NULL)
    LIMIT 1
  `;

  check(others.length === 0, 'Sin otros clientes detectados antes de escribir');
}

// Recupera el estado original de una moneda modificada.
async function restore(currency) {
  await prisma.currency.update({
    where: { code: currency.code },
    data: {
      active: currency.active,
      updatedAt: currency.updatedAt,
    },
  });

  touched.delete(currency.code);
}

// Ejecuta la limpieza por etapas independientes.
async function cleanUp() {
  let ok = true;

  async function attempt(label, action) {
    try {
      await action();
    } catch {
      ok = false;
      console.error('Limpieza pendiente en ' + label);
    }
  }

  for (const item of fixtures) {
    await attempt('cuenta ' + item.letter, async () => {
      await prisma.$transaction(async (tx) => {
        const user = await tx.user.findUnique({
          where: { email: item.email },
          select: {
            id: true,
            nickname: true,
            wallet: { select: { id: true } },
          },
        });

        if (!user) return;

        if (user.nickname !== item.nickname || (item.id && user.id !== item.id)) {
          throw new Failure('Identidad inesperada');
        }

        if (user.wallet) {
          if (item.walletId && item.walletId !== user.wallet.id) {
            throw new Failure('Otra billetera');
          }

          await tx.balance.deleteMany({
            where: { walletId: user.wallet.id },
          });

          await tx.wallet.delete({
            where: { id: user.wallet.id },
          });
        }

        await tx.authSession.deleteMany({
          where: { userId: user.id },
        });

        await tx.user.delete({
          where: { id: user.id },
        });
      });
    });
  }

  for (const currency of originals) {
    if (touched.has(currency.code)) {
      await attempt(currency.code, () => restore(currency));
    }
  }

  if (euroAttempted) {
    await attempt('EUR sintético', () =>
      prisma.currency.deleteMany({
        where: {
          code: 'EUR',
          name: euroName,
        },
      }),
    );
  }

  await attempt('inventario final', async () => {
    check((await snapshot()) === initial, 'Las 15 tablas recuperaron su contenido inicial');
  });

  return ok;
}

// Comprueba los endpoints reales con datos sintéticos.
async function exercise() {
  const { app } = await import('../src/app.ts');
  const { default: request } = await import('supertest');
  const { registerUser } = await import('../src/modules/auth/auth.register.ts');
  const { createAuthSession } = await import('../src/modules/auth/auth.session.ts');
  const { getAccessTokenService } = await import('../src/modules/auth/auth.config.ts');

  const access = getAccessTokenService();
  const phone = randomInt(1000000000, 8999999999);

  async function fixture(letter, offset) {
    const item = {
      letter,
      email: `wallet-${letter}-${runId}@example.com`,
      nickname: `wallet_${letter}_${runId}`,
    };

    fixtures.push(item);

    const user = await registerUser({
      email: item.email,
      nickname: item.nickname,
      password: 'Prueba local ' + randomUUID(),
      phoneNumber: '+57' + (phone + offset),
      countryCode: 'CO',
    });

    item.id = user.id;

    check(Boolean(user.wallet), 'Billetera creada para ' + letter);

    item.walletId = user.wallet.id;

    check(
      user.wallet.balances
        .map((x) => x.currencyCode)
        .sort()
        .join() === codes &&
        user.wallet.balances.every(
          (x) => x.amount.toFixed(8) === (x.currencyCode === 'USD' ? '100.00000000' : '0.00000000'),
        ),
      'Cuatro saldos iniciales sin EUR para ' + letter,
    );

    // Preparación sintética, sin correo ni login HTTP.
    const verified = await prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
      select: { passwordHash: true },
    });

    const session = await createAuthSession(user.id, verified.passwordHash, access);

    return {
      ...item,
      ...session,
      sessionId: access.verify(session.accessToken).sessionId,
    };
  }

  await exclusive();

  stage = 'Moneda sintética y cuentas';

  euroAttempted = true;

  await prisma.currency.create({
    data: {
      code: 'EUR',
      name: euroName,
      symbol: '€',
      active: true,
      decimalPlaces: 2,
    },
  });

  check((await prisma.currency.count({ where: { active: true } })) === 5, 'EUR activo en la base');

  const a = await fixture('a', 0);
  const b = await fixture('b', 1);

  const large = '999999999999.99999999';
  const small = '0.00000001';

  for (const [currencyCode, amount] of [
    ['USD', large],
    ['COP', small],
  ]) {
    await prisma.balance.update({
      where: {
        walletId_currencyCode: {
          walletId: a.walletId,
          currencyCode,
        },
      },
      data: { amount },
    });
  }

  const get = (path, account = a) =>
    request(app).get(path).auth(account.accessToken, { type: 'bearer' });

  async function read(path, account = a) {
    const response = await get(path, account);

    check(
      response.status === 200 &&
        response.headers['cache-control'] === 'no-store' &&
        !response.headers['set-cookie'],
      'HTTP 200 sin caché ni nueva cookie en ' + path,
    );

    return response.body.data;
  }

  async function wallet(account, path = paths[0]) {
    const data = await read(path, account);

    check(data.id === account.walletId, 'Billetera propia de ' + account.letter);

    check(
      data.totalUsd === null && data.totalUsdReason === 'RATES_UNAVAILABLE',
      'Valorización pendiente de tasas',
    );

    check(
      data.balances.map((x) => x.currencyCode).join() === codes &&
        data.balances.every(
          (x) =>
            typeof x.amount === 'string' && /^\d+\.\d{8}$/.test(x.amount) && x.decimalPlaces === 2,
        ),
      'Cuatro balances ordenados con importes exactos como texto',
    );

    return data.balances;
  }

  async function catalog(expected, suffix = '') {
    const data = await read(paths[1] + suffix);

    check(
      data.map((x) => x.code).join() === expected &&
        data.every((x) => Object.keys(x).sort().join() === 'code,decimalPlaces,name,symbol'),
      'Catálogo exacto sin EUR ' + (expected || '(vacío)'),
    );
  }

  stage = 'Lecturas HTTP y aislamiento';

  const before = await snapshot();

  const wa = await wallet(a);

  check(wa.find((x) => x.currencyCode === 'USD').amount === large, 'Importe máximo');

  check(wa.find((x) => x.currencyCode === 'COP').amount === small, 'Importe mínimo positivo');

  const wb = await wallet(b);

  check(
    a.walletId !== b.walletId && wb.find((x) => x.currencyCode === 'USD').amount === '100.00000000',
    'Billetera de B independiente',
  );

  await wallet(a, `/api/wallet?userId=${b.id}&walletId=${b.walletId}`);

  check((await get('/api/wallet/' + b.walletId)).status === 404, 'Sin selección de otra billetera');

  await catalog(codes);

  await catalog(codes, '?code=EUR');

  check((await snapshot()) === before, 'Lecturas sin cambios en las 15 tablas');

  stage = 'Autenticación y sesiones';

  for (const path of paths) {
    check((await request(app).get(path)).status === 401, 'Sin Bearer en ' + path);

    const cookie = 'studelyx_refresh=' + a.refreshToken;

    check(
      (await request(app).get(path).set('Cookie', cookie)).status === 401,
      'Solo cookie ' + path,
    );
  }

  async function denied(status, label) {
    for (const path of paths) {
      check((await get(path)).status === status, label + ' ' + path);
    }
  }

  const updateUser = (data) =>
    prisma.user.update({
      where: { id: a.id },
      data,
    });

  const updateSession = (data) =>
    prisma.authSession.update({
      where: { id: a.sessionId },
      data,
    });

  await updateUser({ isActive: false });

  await denied(403, 'Cuenta inactiva');

  await updateUser({
    isActive: true,
    emailVerifiedAt: null,
  });

  await denied(403, 'Cuenta sin verificar');

  await updateUser({
    emailVerifiedAt: new Date(),
  });

  await updateSession({
    expiresAt: new Date(0),
  });

  await denied(401, 'Sesión vencida');

  await updateSession({
    expiresAt: a.refreshExpiresAt,
    revokedAt: new Date(),
  });

  await denied(401, 'Sesión revocada');

  await updateSession({
    revokedAt: null,
  });

  stage = 'Monedas inactivas';

  touched.add('USD');

  await prisma.currency.update({
    where: { code: 'USD' },
    data: { active: false },
  });

  const inactive = (await wallet(a)).find((x) => x.currencyCode === 'USD');

  check(inactive.active === false && inactive.amount === large, 'USD inactivo conserva su saldo');

  await catalog('ARS,COP,PEN', '?active=false');

  for (const currency of originals) {
    touched.add(currency.code);
  }

  await prisma.currency.updateMany({
    where: {
      code: { in: originals.map((x) => x.code) },
    },
    data: { active: false },
  });

  await catalog('');

  for (const currency of originals) {
    await restore(currency);
  }

  stage = 'Billetera ausente';

  await prisma.balance.deleteMany({
    where: { walletId: a.walletId },
  });

  await prisma.wallet.delete({
    where: { id: a.walletId },
  });

  const absent = await get(paths[0]);

  check(
    absent.status === 404 && absent.body.error.code === 'WALLET_NOT_FOUND',
    'Billetera ausente devuelve 404',
  );

  check(
    (await prisma.wallet.count({ where: { userId: a.id } })) === 0,
    'Sin recreación automática',
  );
}

async function main() {
  const mode = process.argv[2];

  check(
    process.argv.length === 3 && ['--check-only', '--run-local'].includes(mode),
    'Modo explícito --check-only o --run-local',
  );

  const hashes = inspectFiles();

  if (mode === '--check-only') {
    console.log('Revisión de archivos completada sin conexión.');
    return;
  }

  stage = 'Configuración local';

  const url = configure();

  const { env } = await import('../src/config/env.ts');

  check(
    env.DATABASE_URL === url && process.env.DIRECT_URL === url && env.NODE_ENV === 'test',
    'Destino efectivo de la aplicación confirmado',
  );

  ({ prisma } = await import('../src/config/database.ts'));

  ({ Prisma } = await import('../src/generated/prisma/client.ts'));

  stage = 'Inventario previo';

  await verifyDatabase(hashes);

  originals = await prisma.currency.findMany({
    orderBy: { code: 'asc' },
  });

  check(
    originals.map((x) => x.code).join() === codes &&
      originals.every((x) => x.active && x.decimalPlaces === 2),
    'Cuatro monedas originales activas',
  );

  initial = await snapshot(true);

  check(Boolean(initial), 'Base inicial sin datos ajenos');

  console.log('Identificador de prueba ' + runId);

  result = 'FALLIDA';

  await exercise();

  result = 'APROBADA';
}

try {
  await main();
} catch (error) {
  failed = true;

  console.error('Fallo en ' + stage, error instanceof Failure ? error.message : 'Error interno');
} finally {
  if (euroAttempted) {
    cleanup = 'NO CONFIRMADA';

    try {
      if (await cleanUp()) {
        cleanup = 'CONFIRMADA';
      }
    } catch {
      console.error('Limpieza interrumpida');
    }

    if (cleanup !== 'CONFIRMADA') {
      failed = true;
      console.error('Revisar el entorno antes de repetir. No borrar tablas.');
    }
  }

  if (prisma) {
    await prisma.$disconnect().catch(() => {
      failed = true;
      console.error('Desconexión no confirmada');
    });
  }
}

console.log('Prueba funcional ' + result);
console.log('Limpieza ' + cleanup);
console.log('Comprobaciones correctas ' + checks);
console.log('Resultado global ' + (failed ? 'FALLO' : 'CORRECTO'));

process.exitCode = failed ? 1 : 0;
