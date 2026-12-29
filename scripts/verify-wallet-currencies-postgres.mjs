import { createHash, randomUUID, randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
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
let initialSnapshot;
let originalCurrencies = [];
let mutationsStarted = false;
let checks = 0;
let failure = false;
const createdUsers = [];
const createdWallets = [];

class CheckFailure extends Error {}

function check(condition, label) {
  if (!condition) throw new CheckFailure(label);
  checks++;
  console.log(`OK ${checks}: ${label}`);
}

const load = (relative) => import(pathToFileURL(resolve(root, relative)).href);

async function snapshot() {
  const result = {};
  for (const table of tables) {
    // Identificadores exclusivos de la lista fija anterior, sin entrada del cliente.
    const [row] = await prisma.$queryRaw(Prisma.sql`
      SELECT COALESCE(
        jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]'::jsonb
      )::text AS content
      FROM ${Prisma.raw(`"public"."${table}"`)} AS t
    `);
    result[table] = createHash('sha256').update(row.content).digest('hex');
  }
  return result;
}

function unchanged(before, after) {
  return tables.every((table) => before[table] === after[table]);
}

async function restoreCurrencies() {
  for (const currency of originalCurrencies) {
    await prisma.currency.update({
      where: { code: currency.code },
      data: { active: currency.active, updatedAt: currency.updatedAt },
    });
  }
}

async function main() {
  check(process.env.NODE_ENV === 'test', 'Modo de pruebas confirmado');
  for (const name of ['DATABASE_URL', 'DIRECT_URL']) {
    const connection = new URL(process.env[name]);
    check(
      connection.protocol === 'postgresql:' &&
        connection.hostname === '127.0.0.1' &&
        connection.port === '55432' &&
        connection.pathname === '/studelyx_wallet_test' &&
        decodeURIComponent(connection.username) === 'studelyx_wallet_test_user' &&
        Boolean(connection.password) &&
        !connection.search &&
        !connection.hash,
      `${name}: destino local exclusivo confirmado`,
    );
  }
  check(process.env.INITIAL_USD_BALANCE === '100.00', 'Saldo inicial de la prueba confirmado');
  check(
    existsSync(resolve(root, 'src/modules/wallet/wallet.service.ts')) &&
      existsSync(resolve(root, 'src/modules/currencies/currencies.service.ts')),
    'Los dos módulos existen en el proyecto actual',
  );
  check(
    execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim() ===
      'feature/wallet-currencies',
    'Rama de trabajo confirmada',
  );

  ({ prisma } = await load('src/config/database.ts'));
  ({ Prisma } = await load('src/generated/prisma/client.ts'));
  const [identity] = await prisma.$queryRaw`
    SELECT current_database() AS database, current_user AS role,
      host(inet_server_addr()) AS host, inet_server_port() AS port,
      current_setting('TimeZone') AS timezone
  `;
  check(
    identity.database === 'studelyx_wallet_test' &&
      identity.role === 'studelyx_wallet_test_user' &&
      identity.host === '127.0.0.1' &&
      identity.port === 55432 &&
      identity.timezone === 'UTC',
    'Destino físico y UTC confirmados',
  );
  const actualTables = await prisma.$queryRaw`
    SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public' ORDER BY tablename
  `;
  check(
    JSON.stringify(actualTables.map((row) => row.tablename).sort()) ===
      JSON.stringify([...tables].sort()),
    'Las 15 tablas esperadas existen',
  );
  check((await prisma.user.count()) === 0, 'La base aislada no contiene usuarios previos');
  originalCurrencies = await prisma.currency.findMany({ orderBy: { code: 'asc' } });
  check(
    originalCurrencies.map((item) => item.code).join(',') === 'ARS,COP,PEN,USD' &&
      originalCurrencies.every((item) => item.active && item.decimalPlaces === 2),
    'Las cuatro monedas están activas y tienen dos decimales de presentación',
  );
  check((await prisma.authRateLimit.count()) === 0, 'Sin contadores de autenticación previos');
  initialSnapshot = await snapshot();

  const { app } = await load('src/app.ts');
  const request = (await load('node_modules/supertest/index.js')).default;
  const { registerUser } = await load('src/modules/auth/auth.register.ts');
  const { createAuthSession } = await load('src/modules/auth/auth.session.ts');
  const { getAccessTokenService } = await load('src/modules/auth/auth.config.ts');
  const access = getAccessTokenService();
  const runId = randomUUID().replaceAll('-', '').slice(0, 12);
  const phone = randomInt(1000000000, 8999999999);

  async function fixture(letter, offset) {
    const user = await registerUser({
      email: `wallet-${letter}-${runId}@example.com`,
      password: `Prueba local ${randomUUID()}`,
      phoneNumber: `+57${phone + offset}`,
      countryCode: 'CO',
      nickname: `wallet_${letter}_${runId}`,
    });
    createdUsers.push(user.id);
    check(Boolean(user.wallet), `Usuario ${letter}: registro con billetera`);
    createdWallets.push(user.wallet.id);
    check(
      user.wallet.balances.length === 4 &&
        user.wallet.balances.every(
          (item) =>
            item.amount.toFixed(8) ===
            (item.currencyCode === 'USD' ? '100.00000000' : '0.00000000'),
        ),
      `Usuario ${letter}: cuatro saldos iniciales correctos`,
    );
    // Preparación de cuentas sintéticas; no es una prueba de verificación por correo.
    const verified = await prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
      select: { passwordHash: true },
    });
    const session = await createAuthSession(user.id, verified.passwordHash, access);
    return {
      id: user.id,
      walletId: user.wallet.id,
      ...session,
      sessionId: access.verify(session.accessToken).sessionId,
    };
  }

  mutationsStarted = true;
  const a = await fixture('a', 0);
  const b = await fixture('b', 1);
  await prisma.balance.update({
    where: {
      walletId_currencyCode: {
        walletId: a.walletId,
        currencyCode: 'USD',
      },
    },
    data: { amount: '999999999999.99999999' },
  });
  await prisma.balance.update({
    where: {
      walletId_currencyCode: {
        walletId: a.walletId,
        currencyCode: 'COP',
      },
    },
    data: { amount: '0.00000001' },
  });

  const get = (path, account = a) =>
    request(app).get(path).auth(account.accessToken, { type: 'bearer' });
  const beforeRead = await snapshot();
  const wa = await get('/api/wallet');
  check(wa.status === 200 && wa.body.data.id === a.walletId, 'A recibe su billetera real');
  check(wa.headers['cache-control'] === 'no-store', 'Billetera privada sin caché');
  check(
    wa.body.data.balances.map((item) => item.currencyCode).join(',') === 'ARS,COP,PEN,USD',
    'Balances ordenados por código',
  );
  check(
    wa.body.data.balances.find((item) => item.currencyCode === 'USD').amount ===
      '999999999999.99999999',
    'Importe grande conservado exactamente',
  );
  check(
    wa.body.data.balances.find((item) => item.currencyCode === 'COP').amount === '0.00000001',
    'Importe mínimo conservado exactamente',
  );
  check(
    wa.body.data.balances.every(
      (item) => typeof item.amount === 'string' && /^\d+\.\d{8}$/.test(item.amount),
    ),
    'Importes enviados como texto con ocho decimales',
  );
  const wb = await get('/api/wallet', b);
  check(
    wb.status === 200 && wb.body.data.id === b.walletId && wb.body.data.id !== wa.body.data.id,
    'B recibe una billetera distinta',
  );
  check(
    wb.body.data.balances.find((item) => item.currencyCode === 'USD').amount === '100.00000000',
    'El saldo de B permanece intacto',
  );
  const tampered = await get(`/api/wallet?userId=${b.id}&walletId=${b.walletId}`);
  check(
    tampered.status === 200 && tampered.body.data.id === a.walletId,
    'Los parámetros no permiten que A consulte la billetera de B',
  );
  check(
    (await get(`/api/wallet/${b.walletId}`)).status === 404,
    'No existe una ruta para seleccionar una billetera ajena',
  );
  const catalog = await get('/api/currencies');
  check(
    catalog.status === 200 &&
      catalog.body.data.map((item) => item.code).join(',') === 'ARS,COP,PEN,USD',
    'Catálogo real ordenado con cuatro monedas',
  );
  check(catalog.headers['cache-control'] === 'no-store', 'Catálogo sin caché');
  check(
    catalog.body.data.every(
      (item) => Object.keys(item).sort().join(',') === 'code,decimalPlaces,name,symbol',
    ),
    'El catálogo entrega únicamente los campos acordados',
  );
  check(
    unchanged(beforeRead, await snapshot()),
    'Las consultas no alteraron ninguna de las 15 tablas',
  );

  for (const path of ['/api/wallet', '/api/currencies']) {
    check((await request(app).get(path)).status === 401, `${path}: rechaza la ausencia de Bearer`);
    check(
      (await request(app).get(path).set('Cookie', `studelyx_refresh=${a.refreshToken}`)).status ===
        401,
      `${path}: una cookie sola no autentica`,
    );
  }
  await prisma.user.update({ where: { id: a.id }, data: { isActive: false } });
  check(
    (await get('/api/wallet')).status === 403 && (await get('/api/currencies')).status === 403,
    'Ambas rutas rechazan una cuenta inactiva',
  );
  await prisma.user.update({
    where: { id: a.id },
    data: { isActive: true, emailVerifiedAt: null },
  });
  check(
    (await get('/api/wallet')).status === 403 && (await get('/api/currencies')).status === 403,
    'Ambas rutas rechazan una cuenta sin correo verificado',
  );
  await prisma.user.update({ where: { id: a.id }, data: { emailVerifiedAt: new Date() } });
  await prisma.authSession.update({ where: { id: a.sessionId }, data: { expiresAt: new Date(0) } });
  check(
    (await get('/api/wallet')).status === 401 && (await get('/api/currencies')).status === 401,
    'Ambas rutas rechazan una sesión vencida',
  );
  await prisma.authSession.update({
    where: { id: a.sessionId },
    data: {
      expiresAt: a.refreshExpiresAt,
      revokedAt: new Date(),
    },
  });
  check(
    (await get('/api/wallet')).status === 401 && (await get('/api/currencies')).status === 401,
    'Ambas rutas rechazan una sesión revocada',
  );
  await prisma.authSession.update({ where: { id: a.sessionId }, data: { revokedAt: null } });

  await prisma.currency.update({ where: { code: 'USD' }, data: { active: false } });
  const inactive = await get('/api/wallet');
  check(
    inactive.status === 200 &&
      inactive.body.data.balances.some(
        (item) =>
          item.currencyCode === 'USD' &&
          item.active === false &&
          item.amount === '999999999999.99999999',
      ),
    'Una moneda inactiva conserva su balance visible',
  );
  const activeOnly = await get('/api/currencies?active=false');
  check(
    activeOnly.status === 200 &&
      activeOnly.body.data.map((item) => item.code).join(',') === 'ARS,COP,PEN',
    'El catálogo excluye USD inactivo incluso con parámetros manipulados',
  );
  await prisma.currency.updateMany({
    where: { code: { in: originalCurrencies.map((item) => item.code) } },
    data: { active: false },
  });
  const empty = await get('/api/currencies');
  check(
    empty.status === 200 && Array.isArray(empty.body.data) && empty.body.data.length === 0,
    'Sin monedas activas, el catálogo responde 200 y una lista vacía',
  );
  await restoreCurrencies();

  await prisma.balance.deleteMany({ where: { walletId: a.walletId } });
  await prisma.wallet.delete({ where: { id: a.walletId } });
  const absent = await get('/api/wallet');
  check(
    absent.status === 404 && absent.body.error.code === 'WALLET_NOT_FOUND',
    'Una cuenta sin billetera recibe el error acordado',
  );
  check(
    (await prisma.wallet.count({ where: { userId: a.id } })) === 0,
    'La consulta no recrea la billetera ausente',
  );
}

try {
  await main();
} catch (error) {
  failure = true;
  console.error(
    error instanceof CheckFailure
      ? `FALLO: ${error.message}`
      : 'No se completó la prueba; se intentará la limpieza selectiva. No se muestran detalles sensibles.',
  );
} finally {
  if (prisma) {
    try {
      if (mutationsStarted) {
        await restoreCurrencies();
        await prisma.authSession.deleteMany({ where: { userId: { in: createdUsers } } });
        await prisma.balance.deleteMany({ where: { walletId: { in: createdWallets } } });
        await prisma.wallet.deleteMany({
          where: { id: { in: createdWallets }, userId: { in: createdUsers } },
        });
        await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
        check(
          unchanged(initialSnapshot, await snapshot()),
          'Limpieza final: las 15 tablas coinciden exactamente con su estado inicial',
        );
      }
    } catch {
      failure = true;
      console.error(
        'La limpieza o su verificación no se completó. No repetir ni borrar tablas; revisar primero.',
      );
    }
    await prisma.$disconnect().catch(() => {
      failure = true;
    });
  }
}
await new Promise((done) =>
  process.stdout.write(
    `Comprobaciones aprobadas: ${checks}. Resultado: ${failure ? 'FALLO' : 'CORRECTO'}.\n`,
    done,
  ),
);
// Ya terminaron las consultas, la limpieza y disconnect. El proceso de prueba
// también cierra las conexiones o temporizadores ociosos del adaptador externo.
process.exit(failure ? 1 : 0);
