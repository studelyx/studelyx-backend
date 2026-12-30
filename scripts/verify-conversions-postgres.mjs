import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const project = realpathSync(process.cwd());
const codes = ['ARS', 'COP', 'PEN', 'USD'];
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
].sort();
const imported = (path) => import(pathToFileURL(join(project, path)).href);
const require = createRequire(join(project, 'package.json'));
const { Pool } = require('pg');
const request = require('supertest');

function guard() {
  assert.equal(
    JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')).name,
    'studelyx-backend',
  );
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.INITIAL_USD_BALANCE, '100.00');
  assert.equal(process.env.DATABASE_URL, process.env.DIRECT_URL);
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.protocol, 'postgresql:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.port, '55433');
  assert.equal(url.pathname, '/studelyx_rates_test');
  assert.equal(decodeURIComponent(url.username), 'studelyx_rates_test_user');
  assert.ok(url.password);
  assert.equal(url.search, '');
  assert.equal(url.hash, '');
  const branch = spawnSync('git', ['branch', '--show-current'], { cwd: project, encoding: 'utf8' });
  assert.equal(branch.status, 0);
  assert.equal(branch.stdout.trim(), 'feature/conversions');
}

async function identity(pool) {
  const {
    rows: [row],
  } = await pool.query(`SELECT current_database() AS db, current_user AS role,
    host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('TimeZone') AS timezone,
    rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname=current_user`);
  assert.equal(row.db, 'studelyx_rates_test');
  assert.equal(row.role, 'studelyx_rates_test_user');
  assert.equal(row.host, '127.0.0.1');
  assert.equal(row.port, 55433);
  assert.equal(row.timezone, 'UTC');
  for (const key of ['rolsuper', 'rolcreatedb', 'rolcreaterole', 'rolreplication', 'rolbypassrls'])
    assert.equal(row[key], false);
}

async function snapshot(pool) {
  const result = {};
  for (const table of tables) {
    const {
      rows: [row],
    } = await pool.query(
      `SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]'::jsonb)::text AS value FROM public."${table}" t`,
    );
    result[table] = createHash('sha256').update(row.value).digest('hex');
  }
  return result;
}

async function main() {
  guard();
  if (process.argv.includes('--diagnostics')) {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      const start = Date.now();
      try {
        const response = await originalFetch(...args);
        console.log(
          `Diagnóstico de transporte: HTTP ${response.status}; ${Date.now() - start} ms.`,
        );
        return response;
      } catch (error) {
        console.log(
          `Diagnóstico de transporte: ${error?.name ?? 'Error'}; ${Date.now() - start} ms.`,
        );
        throw error;
      }
    };
  }
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 2,
    idleTimeoutMillis: 1000,
  });
  const { prisma } = await imported('src/config/database.ts');
  const { Prisma } = await imported('src/generated/prisma/client.ts');
  const { previewConversion } = await imported('src/modules/conversions/conversions.service.ts');
  const { registerUser } = await imported('src/modules/auth/auth.register.ts');
  const { createAuthSession } = await imported('src/modules/auth/auth.session.ts');
  const { getAccessTokenService } = await imported('src/modules/auth/auth.config.ts');
  const { app } = await imported('src/app.ts');
  const Decimal = Prisma.Decimal.clone({ precision: 50 });
  const tag = randomBytes(6).toString('hex');
  let initial;
  let currencies;
  let userId;
  let walletId;
  let ownsFixtures = false;
  let count = 0;
  let failed = false;
  let stage = 'preparación';
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const check = (label, condition) => {
    stage = label;
    assert.ok(condition, label);
    console.log(`OK ${++count}: ${label}`);
  };
  const rateRows = async () =>
    (
      await pool.query(`SELECT "id", "baseCurrencyCode", "quoteCurrencyCode", "rate", "provider",
    "referenceDate" AT TIME ZONE 'UTC' AS "referenceDate",
    "fetchedAt" AT TIME ZONE 'UTC' AS "fetchedAt",
    "expiresAt" AT TIME ZONE 'UTC' AS "expiresAt"
    FROM "ExchangeRate" ORDER BY "baseCurrencyCode","quoteCurrencyCode","provider"`)
    ).rows;

  try {
    await identity(pool);
    check('Destino físico local y rol restringido confirmados', true);
    const actualTables = (
      await pool.query(
        `SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`,
      )
    ).rows.map((row) => row.tablename);
    check('Las 15 tablas esperadas están presentes', equal(actualTables, tables));
    const migrations = await pool.query(
      `SELECT count(*)::integer AS count FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`,
    );
    check('Las cinco migraciones existentes están aplicadas', migrations.rows[0].count === 5);
    for (const table of ['User', 'AuthSession', 'AuthRateLimit', 'ExchangeRate']) {
      const result = await pool.query(`SELECT count(*)::integer AS count FROM "${table}"`);
      assert.equal(result.rows[0].count, 0);
    }
    currencies = (await pool.query(`SELECT * FROM "Currency" ORDER BY "code"`)).rows;
    check(
      'La base está limpia y conserva las cuatro monedas activas',
      equal(
        currencies.map((row) => row.code),
        codes,
      ) && currencies.every((row) => row.active),
    );
    initial = await snapshot(pool);
    ownsFixtures = true;

    stage = 'cuenta y sesión sintéticas';
    const user = await registerUser({
      email: `conversion-${tag}@example.com`,
      password: `PruebaConversion!${tag}`,
      phoneNumber: `+573${String(parseInt(tag.slice(0, 8), 16))
        .padStart(9, '0')
        .slice(-9)}`,
      countryCode: 'CO',
      firstName: 'Prueba',
      lastName: 'Conversión',
      nickname: `conv_${tag}`,
    });
    userId = user.id;
    walletId = user.wallet.id;
    await pool.query(`UPDATE "User" SET "emailVerifiedAt"=CURRENT_TIMESTAMP WHERE "id"=$1`, [
      userId,
    ]);
    const account = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { passwordHash: true },
    });
    const issuer = getAccessTokenService();
    const auth = await createAuthSession(userId, account.passwordHash, issuer);
    const claims = issuer.verify(auth.accessToken);
    const post = (path = '/api/conversions') =>
      request(app).post(path).set('Authorization', `Bearer ${auth.accessToken}`);
    const input = { sourceCurrencyCode: 'USD', targetCurrencyCode: 'COP', amount: '10' };
    check(
      'Cuenta y sesión de prueba creadas sin enviar correo',
      Boolean(userId && walletId && claims.sessionId),
    );
    const fixtureState = await snapshot(pool);

    stage = 'conversión con tasa real de Frankfurter';
    const live = await previewConversion(input);
    const persisted = await rateRows();
    const pair = persisted.find(
      (row) => row.baseCurrencyCode === 'USD' && row.quoteCurrencyCode === 'COP',
    );
    check(
      'La conversión obtiene tasas reales y las guarda en PostgreSQL',
      persisted.length === 3 && Boolean(pair),
    );
    const expected = new Decimal(input.amount).mul(pair.rate).toFixed(8, Decimal.ROUND_HALF_UP);
    check(
      'El importe convertido coincide con la tasa real persistida',
      live.convertedAmount === expected && live.sourceAmount === '10.00000000',
    );
    check(
      'La respuesta conserva tasa, fuente y fechas de PostgreSQL',
      live.rate === new Decimal(pair.rate).toFixed(12) &&
        live.provider === 'frankfurter' &&
        live.referenceDate === pair.referenceDate.toISOString().slice(0, 10) &&
        live.expiresAt === pair.expiresAt.toISOString(),
    );
    const http = await post().send(input);
    check(
      'HTTP usa autenticación, servicio de conversión y PostgreSQL reales',
      http.status === 200 && equal(http.body.data, live),
    );
    check(
      'La respuesta lleva no-store y no cambia cookies',
      http.headers['cache-control'] === 'no-store' && !http.headers['set-cookie'],
    );
    check(
      'Repetir el cálculo conserva las filas y fechas de la caché',
      equal(await rateRows(), persisted),
    );
    const afterLive = await snapshot(pool);
    check(
      'El cálculo real no modifica ninguna de las otras 14 tablas',
      tables
        .filter((table) => table !== 'ExchangeRate')
        .every((table) => afterLive[table] === fixtureState[table]),
    );

    stage = 'precisión y redondeo con tasas controladas en PostgreSQL';
    const setRate = (rate) =>
      pool.query(
        `UPDATE "ExchangeRate" SET "rate"=$1 WHERE "baseCurrencyCode"='USD' AND "quoteCurrencyCode"='COP' AND "provider"='frankfurter'`,
        [rate],
      );
    for (const [amount, rate, converted] of [
      ['1', '1.000000005000', '1.00000001'],
      ['1', '1.000000004999', '1.00000000'],
      ['0.00000001', '0.500000000000', '0.00000001'],
      ['999999999999.99999999', '1.000000000000', '999999999999.99999999'],
      ['999999999999.99999999', '0.000000000001', '1.00000000'],
      ['999999999999.99999999', '0.999999999999', '999999999998.99999999'],
    ]) {
      await setRate(rate);
      const response = await post().send({ ...input, amount });
      check(
        `Precisión decimal: ${amount} por ${rate}`,
        response.status === 200 &&
          response.body.data.convertedAmount === converted &&
          response.body.data.rate === rate,
      );
    }
    for (const [amount, rate, code] of [
      ['999999999999.99999999', '2.000000000000', 'CONVERSION_AMOUNT_OUT_OF_RANGE'],
      ['0.00000001', '0.000000000001', 'CONVERSION_AMOUNT_TOO_SMALL'],
    ]) {
      await setRate(rate);
      const response = await post().send({ ...input, amount });
      check(
        `Resultado no representable: ${code}`,
        response.status === 422 &&
          response.body.error.code === code &&
          response.body.data === undefined,
      );
    }

    stage = 'validación HTTP con base real';
    for (const body of [
      { ...input, amount: '0' },
      { ...input, amount: 10 },
      { ...input, amount: '1e2' },
      { ...input, amount: '0.123456789' },
      { ...input, targetCurrencyCode: 'USD' },
      { ...input, extra: true },
    ]) {
      const response = await post().send(body);
      check(
        `Cuerpo inválido controlado (${count + 1})`,
        response.status === 400 && response.body.error.code === 'VALIDATION_ERROR',
      );
    }
    const query = await post('/api/conversions?userId=otro').send(input);
    check('No admite parámetros para seleccionar otro usuario', query.status === 400);
    const anonymous = await request(app).post('/api/conversions').send(input);
    check('Sin Bearer no se calcula una conversión', anonymous.status === 401);
    const plain = await post().set('Content-Type', 'text/plain').send('texto');
    check(
      'Un cuerpo sin JSON devuelve 415',
      plain.status === 415 && plain.headers['cache-control'] === 'no-store',
    );
    const malformed = await post().set('Content-Type', 'application/json').send('{');
    check(
      'JSON mal formado devuelve error controlado',
      malformed.status === 400 && malformed.body.error.code === 'INVALID_JSON',
    );
    const huge = await post().send({ text: 'a'.repeat(11000) });
    check(
      'El límite global de 10 KiB se conserva',
      huge.status === 413 && huge.headers['cache-control'] === 'no-store',
    );

    const beforeInactive = await rateRows();
    for (const code of ['USD', 'COP']) {
      await pool.query(`UPDATE "Currency" SET "active"=false WHERE "code"=$1`, [code]);
      const response = await post().send(input);
      check(
        `La moneda inactiva ${code} no permite calcular`,
        response.status === 400 && response.body.error.code === 'VALIDATION_ERROR',
      );
      const original = currencies.find((row) => row.code === code);
      await pool.query(`UPDATE "Currency" SET "active"=$1,"updatedAt"=$2 WHERE "code"=$3`, [
        original.active,
        original.updatedAt,
        code,
      ]);
    }
    check(
      'Los errores de validación no modifican la caché',
      equal(await rateRows(), beforeInactive),
    );

    stage = 'renovación de caché vencida con proveedor real';
    const oldFetched = beforeInactive
      .find((row) => row.quoteCurrencyCode === 'COP')
      .fetchedAt.getTime();
    await pool.query(`UPDATE "ExchangeRate" SET "expiresAt"=$1 WHERE "provider"='frankfurter'`, [
      new Date(Date.now() - 1000),
    ]);
    const renewed = await post().send(input);
    check(
      'Una caché vencida se renueva desde Frankfurter antes del cálculo',
      renewed.status === 200 &&
        Date.parse(renewed.body.data.fetchedAt) > oldFetched &&
        Date.parse(renewed.body.data.expiresAt) > Date.now(),
    );
    check('La renovación conserva tres pares únicos', (await rateRows()).length === 3);
    const beforeAuth = await snapshot(pool);
    check(
      'Precisión, validaciones y renovación no modifican datos financieros',
      tables
        .filter((table) => table !== 'ExchangeRate')
        .every((table) => beforeAuth[table] === fixtureState[table]),
    );

    stage = 'restricciones de la cuenta y sesión';
    await pool.query(`UPDATE "User" SET "isActive"=false WHERE "id"=$1`, [userId]);
    const disabled = await post().send(input);
    check(
      'Una cuenta desactivada en PostgreSQL recibe 403',
      disabled.status === 403 && disabled.body.error.code === 'ACCOUNT_DISABLED',
    );
    await pool.query(`UPDATE "User" SET "isActive"=true WHERE "id"=$1`, [userId]);
    await pool.query(`UPDATE "AuthSession" SET "revokedAt"=CURRENT_TIMESTAMP WHERE "id"=$1`, [
      claims.sessionId,
    ]);
    const revoked = await post().send(input);
    check('Una sesión revocada en PostgreSQL recibe 401', revoked.status === 401);
  } catch (error) {
    failed = true;
    console.error(`Comprobación interrumpida en: ${stage}. No se muestran datos privados.`);
    console.error(
      `Clasificación: ${typeof error?.code === 'string' ? error.code : (error?.name ?? 'Error')}.`,
    );
  } finally {
    try {
      if (ownsFixtures) {
        for (const row of currencies)
          await pool.query(`UPDATE "Currency" SET "active"=$1,"updatedAt"=$2 WHERE "code"=$3`, [
            row.active,
            row.updatedAt,
            row.code,
          ]);
        const ids = (
          await pool.query(
            `SELECT "id" FROM "ExchangeRate" WHERE "provider"='frankfurter' AND "baseCurrencyCode"=ANY($1::text[])`,
            [codes],
          )
        ).rows.map((row) => row.id);
        if (ids.length)
          await pool.query(`DELETE FROM "ExchangeRate" WHERE "id"=ANY($1::text[])`, [ids]);
        if (userId) {
          await pool.query(`DELETE FROM "AuthSession" WHERE "userId"=$1`, [userId]);
          if (walletId) {
            await pool.query(`DELETE FROM "Balance" WHERE "walletId"=$1`, [walletId]);
            await pool.query(`DELETE FROM "Wallet" WHERE "id"=$1 AND "userId"=$2`, [
              walletId,
              userId,
            ]);
          }
          await pool.query(`DELETE FROM "User" WHERE "id"=$1`, [userId]);
        }
        check(
          'Limpieza final: las 15 tablas coinciden exactamente con el estado inicial',
          equal(await snapshot(pool), initial),
        );
      }
    } catch {
      failed = true;
      console.error('La limpieza necesita revisión. Conserva la instancia y no repitas la prueba.');
    }
    await prisma.$disconnect();
    await pool.end();
  }
  console.log(
    `Comprobaciones aprobadas: ${count}. Resultado: ${failed ? 'REQUIERE REVISIÓN' : 'CORRECTO'}.`,
  );
  return failed ? 1 : 0;
}

try {
  const status = await main();
  await new Promise((resolve) => process.stdout.write('', resolve));
  process.exit(status);
} catch {
  console.error('No se pudo completar la comprobación; se omitieron los detalles privados.');
  process.exit(1);
}
