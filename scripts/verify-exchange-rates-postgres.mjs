import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fork, spawnSync } from 'node:child_process';

const project = realpathSync(process.cwd());
const migrations = [
  '20261218021533_init',
  '20261219040000_add_transaction_enums',
  '20261219050000_wallet_features_and_integrity',
  '20261221160000_auth_sessions_and_password_reset',
  '20261224200000_add_auth_rate_limit',
];
const workerArg = '--studelyx-f9-worker';
const workerTokenName = 'STUDELYX_F9_WORKER_TOKEN';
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

function parseMode(argv) {
  if (argv.length !== 3) {
    throw new Error('Invocación inválida: usa exactamente --check-only, --run-local o --run-live.');
  }

  const mode = argv[2];
  if (!['--check-only', '--run-local', '--run-live'].includes(mode)) {
    throw new Error('Modo desconocido o combinación inválida.');
  }

  return mode;
}

function inspectFiles() {
  assert.equal(
    JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')).name,
    'studelyx-backend',
  );

  const folders = readdirSync(join(project, 'prisma/migrations'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  assert.equal(folders.join(), migrations.join());

  for (const name of migrations) {
    const path = `prisma/migrations/${name}/migration.sql`;
    const source = readFileSync(join(project, path), 'utf8').replaceAll('\r\n', '\n');
    const git = spawnSync('git', ['show', `HEAD:${path}`], {
      cwd: project,
      encoding: 'utf8',
    });
    assert.equal(git.status, 0);
    assert.equal(source, git.stdout.replaceAll('\r\n', '\n'));
  }
}

function migrationHashes() {
  return migrations.map((name) => {
    const path = `prisma/migrations/${name}/migration.sql`;
    const source = readFileSync(join(project, path), 'utf8').replaceAll('\r\n', '\n');
    const lfHash = createHash('sha256').update(source).digest('hex');
    const crlfHash = createHash('sha256').update(source.replaceAll('\n', '\r\n')).digest('hex');
    return [lfHash, crlfHash];
  });
}

function guard() {
  assert.equal(
    JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')).name,
    'studelyx-backend',
  );
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.INITIAL_USD_BALANCE, '100.00');
  assert.equal(process.env.DATABASE_URL, process.env.DIRECT_URL);
  assert.equal(process.env.AWS_EC2_METADATA_DISABLED, 'true');
  assert.equal(process.env.DOTENV_CONFIG_QUIET, 'true');
  assert.ok(process.env.DOTENV_CONFIG_PATH);
  assert.equal(existsSync(process.env.DOTENV_CONFIG_PATH), false);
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
  assert.equal(branch.stdout.trim(), 'feature/exchange-rates');
  const envSource = readFileSync(join(project, 'src/config/env.ts'), 'utf8');
  for (const declaration of ['NODE_ENV:', 'PORT:', 'FRONTEND_URL:', 'DATABASE_URL:']) {
    assert.ok(envSource.includes(declaration), `env.ts no declara ${declaration}`);
  }
  for (const required of ['DATABASE_URL', 'DIRECT_URL', 'NODE_ENV', 'PORT', 'FRONTEND_URL']) {
    assert.ok(process.env[required], `worker sin variable necesaria ${required}`);
  }
}

function configure() {
  const password = process.env.RATES_TEST_PASSWORD;
  assert.match(password ?? '', /^[a-f0-9]{64}$/);
  assert.equal(process.env.NODE_ENV, 'test');

  for (const key of Object.keys(process.env)) {
    if (
      /^(PG|PG[A-Z_]*|DOTENV_|AWS_|SES_|JWT_|AUTH_|DATABASE_URL$|DIRECT_URL$|RATES_TEST_PASSWORD$)/i.test(
        key,
      )
    ) {
      delete process.env[key];
    }
  }

  const url =
    'postgresql://studelyx_rates_test_user:' + password + '@127.0.0.1:55433/studelyx_rates_test';
  const emptyPath = join(project, `.env.rates-absent-${randomBytes(8).toString('hex')}`);
  assert.equal(existsSync(emptyPath), false);

  Object.assign(process.env, {
    DOTENV_CONFIG_PATH: emptyPath,
    DOTENV_CONFIG_QUIET: 'true',
    DATABASE_URL: url,
    DIRECT_URL: url,
    NODE_ENV: 'test',
    INITIAL_USD_BALANCE: '100.00',
    FRONTEND_URL: 'http://localhost:5173',
    PORT: '3000',
    TZ: 'UTC',
    JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
    AUTH_RATE_LIMIT_SECRET: randomBytes(32).toString('hex'),
    AWS_EC2_METADATA_DISABLED: 'true',
  });

  return url;
}

function installLocalFetchGuard() {
  let attempts = 0;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input) => {
    attempts++;
    let url;

    try {
      url = new URL(String(input));
    } catch {
      throw new Error('Llamada externa sintética rechazada');
    }

    if (url.origin !== 'https://api.frankfurter.dev' || url.pathname !== '/v2/rates') {
      throw new Error('Destino externo no autorizado');
    }

    const base = url.searchParams.get('base');
    const quotes = (url.searchParams.get('quotes') ?? '').split(',').filter(Boolean);
    const values = { ARS: '1500', COP: '4000', PEN: '3.75', USD: '1' };

    if (
      !['USD', 'PEN', 'COP', 'ARS'].includes(base ?? '') ||
      quotes.length === 0 ||
      quotes.some((quote) => !['USD', 'PEN', 'COP', 'ARS'].includes(quote) || quote === base) ||
      new Set(quotes).size !== quotes.length
    ) {
      throw new Error('Consulta sintética inválida');
    }

    const date = new Date().toISOString().slice(0, 10);
    return new Response(
      JSON.stringify(
        quotes.map((quote) => ({
          base,
          quote,
          date,
          rate: Number(values[quote]),
        })),
      ),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  };

  return {
    get attempts() {
      return attempts;
    },
    restore() {
      globalThis.fetch = originalFetch;
    },
  };
}

function sample(quotes, time = new Date(), values = {}) {
  const midnight = new Date(Date.UTC(time.getUTCFullYear(), time.getUTCMonth(), time.getUTCDate()));
  return quotes.map((quoteCurrencyCode) => ({
    quoteCurrencyCode,
    rate: values[quoteCurrencyCode] ?? '2.500000000000',
    referenceDate: midnight,
    fetchedAt: time,
    expiresAt: new Date(time.getTime() + 3600000),
  }));
}

async function identity(pool, prisma) {
  const {
    rows: [row],
  } = await pool.query(`SELECT current_database() AS db, current_user AS role,
    session_user AS session_role, host(inet_server_addr()) AS host,
    inet_server_port() AS port, current_setting('TimeZone') AS timezone,
    current_schema() AS schema_name, current_setting('search_path') AS search_path,
    pg_is_in_recovery() AS recovery,
    rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
    FROM pg_roles WHERE rolname=current_user`);
  assert.equal(row.db, 'studelyx_rates_test');
  assert.equal(row.role, 'studelyx_rates_test_user');
  assert.equal(row.session_role, row.role);
  assert.equal(row.host, '127.0.0.1');
  assert.equal(row.port, 55433);
  assert.equal(row.timezone, 'UTC');
  assert.equal(row.schema_name, 'public');
  assert.match(row.search_path, /public/);
  assert.equal(row.recovery, false);
  for (const key of ['rolsuper', 'rolcreatedb', 'rolcreaterole', 'rolreplication', 'rolbypassrls'])
    assert.equal(row[key], false);

  const [prismaRow] = await prisma.$queryRaw`
    SELECT
      current_database() AS db,
      current_user::text AS role,
      session_user::text AS session_role,
      host(inet_server_addr()) AS host,
      inet_server_port() AS port,
      current_setting('TimeZone') AS timezone,
      current_schema()::text AS schema_name,
      current_setting('search_path') AS search_path,
      pg_is_in_recovery() AS recovery
  `;

  assert.equal(prismaRow.db, row.db);
  assert.equal(prismaRow.role, row.role);
  assert.equal(prismaRow.session_role, row.session_role);
  assert.equal(prismaRow.host, row.host);
  assert.equal(prismaRow.port, row.port);
  assert.equal(prismaRow.timezone, row.timezone);
  assert.equal(prismaRow.schema_name, row.schema_name);
  assert.equal(prismaRow.search_path, row.search_path);
  assert.equal(prismaRow.recovery, row.recovery);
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

async function worker() {
  if (
    process.argv[2] !== workerArg ||
    !process.connected ||
    !process.send ||
    process.ppid <= 1 ||
    !process.env[workerTokenName]
  ) {
    throw new Error('Invocación manual de worker rechazada.');
  }

  guard();
  const fetchGuard = installLocalFetchGuard();
  const require = createRequire(join(project, 'package.json'));
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const { prisma } = await imported('src/config/database.ts');
  try {
    await identity(pool, prisma);
    const go = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Sin coordinación')), 15000);
      process.once('message', (message) => {
        clearTimeout(timer);
        message?.type === 'go' && message?.token === process.env[workerTokenName]
          ? resolve()
          : reject(new Error('Mensaje incorrecto'));
      });
    });
    process.send({ type: 'ready' });
    await go;
    const { createExchangeRatesService } = await imported(
      'src/modules/exchange-rates/exchange-rates.service.ts',
    );
    const service = createExchangeRatesService({
      fetchRates: async (_base, quotes) => {
        process.send({ type: 'provider' });
        await new Promise((resolve) => setTimeout(resolve, 500));
        return sample(quotes);
      },
    });
    const result = await service.getExchangeRates('USD');
    await new Promise((resolve, reject) =>
      process.send({ type: 'done', result }, (error) => (error ? reject(error) : resolve())),
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
    fetchGuard.restore();
  }
}

async function main() {
  const password = process.env.RATES_TEST_PASSWORD;
  assert.match(password ?? '', /^[a-f0-9]{64}$/);
  configure();
  const fetchGuard = installLocalFetchGuard();
  guard();
  const require = createRequire(join(project, 'package.json'));
  const { Pool } = require('pg');
  const request = require('supertest');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 3,
    idleTimeoutMillis: 1000,
  });
  const { prisma } = await imported('src/config/database.ts');
  const { createExchangeRatesService, getExchangeRates } = await imported(
    'src/modules/exchange-rates/exchange-rates.service.ts',
  );
  const { registerUser } = await imported('src/modules/auth/auth.register.ts');
  const { createAuthSession } = await imported('src/modules/auth/auth.session.ts');
  const { getAccessTokenService } = await imported('src/modules/auth/auth.config.ts');
  const { app } = await imported('src/app.ts');
  const tag = randomBytes(6).toString('hex');
  const trigger = `studelyx_rates_trigger_${tag}`;
  const fn = `studelyx_rates_function_${tag}`;
  let initial;
  let originalCurrencies;
  let userId;
  let walletId;
  let functionCreated = false;
  let triggerCreated = false;
  let passed = 0;
  let failed = false;
  let current = 'preparación';
  let fixtureOwnership = false;
  const workerToken = randomBytes(32).toString('hex');
  const children = new Set();

  const check = (label, condition) => {
    current = label;
    assert.ok(condition, label);
    console.log(`OK ${++passed}: ${label}`);
  };
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const rateRows = async () =>
    (
      await pool.query(
        `SELECT * FROM "ExchangeRate" ORDER BY "baseCurrencyCode","quoteCurrencyCode","provider"`,
      )
    ).rows;
  const expire = () =>
    pool.query(`UPDATE "ExchangeRate" SET "expiresAt" = $1 WHERE "provider"='frankfurter'`, [
      new Date(Date.now() - 1000),
    ]);
  const restoreCurrencies = async () => {
    for (const row of originalCurrencies ?? [])
      await pool.query(`UPDATE "Currency" SET "active"=$1,"updatedAt"=$2 WHERE "code"=$3`, [
        row.active,
        row.updatedAt,
        row.code,
      ]);
  };
  const dropFailure = async () => {
    if (triggerCreated) {
      await pool.query(`DROP TRIGGER "${trigger}" ON "ExchangeRate"`);
      triggerCreated = false;
    }
    if (functionCreated) {
      await pool.query(`DROP FUNCTION "${fn}"()`);
      functionCreated = false;
    }
  };

  try {
    current = 'confirmar identidad y esquema';
    await identity(pool, prisma);
    check('Destino local y rol restringido confirmados', true);
    const actualTables = (
      await pool.query(
        `SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`,
      )
    ).rows.map((row) => row.tablename);
    check('Las 15 tablas esperadas están presentes', equal(actualTables, tables));
    const migrationHistory = await pool.query(
      `SELECT count(*)::integer AS count FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL`,
    );
    check('Las cinco migraciones están aplicadas', migrationHistory.rows[0].count === 5);
    const history = await pool.query(
      `SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS done,
              rolled_back_at IS NULL AS valid, applied_steps_count AS steps
       FROM "_prisma_migrations" ORDER BY migration_name`,
    );
    const hashes = migrationHashes();
    for (let i = 0; i < migrations.length; i++) {
      const row = history.rows[i];
      assert.equal(row.name, migrations[i]);
      assert.equal(row.done, true);
      assert.equal(row.valid, true);
      assert.ok(row.steps > 0);
      assert.ok(hashes[i].includes(row.checksum));
    }
    check('Historial completo, finalización y checksum de las cinco migraciones', true);
    for (const table of ['User', 'AuthSession', 'AuthRateLimit', 'ExchangeRate']) {
      const count = await pool.query(`SELECT count(*)::integer AS count FROM "${table}"`);
      assert.equal(count.rows[0].count, 0);
    }
    originalCurrencies = (await pool.query(`SELECT * FROM "Currency" ORDER BY "code"`)).rows;
    check(
      'Cuatro monedas activas y base sin usuarios ni tasas previas',
      equal(
        originalCurrencies.map((row) => row.code),
        codes,
      ) && originalCurrencies.every((row) => row.active),
    );
    for (const table of tables) {
      const count = await pool.query(`SELECT count(*)::integer AS count FROM public."${table}"`);
      const expected = table === 'Currency' ? 4 : table === '_prisma_migrations' ? 5 : 0;
      assert.equal(count.rows[0].count, expected);
    }
    check('Base sin datos previos: solo monedas y las cinco migraciones', true);
    initial = await snapshot(pool);
    fixtureOwnership = true;

    current = 'crear cuenta y sesión sintéticas';
    const registered = await registerUser({
      email: `rates-${tag}@example.com`,
      password: `PruebaDeTasas!${tag}`,
      phoneNumber: `+573${String(parseInt(tag.slice(0, 8), 16))
        .padStart(9, '0')
        .slice(-9)}`,
      countryCode: 'CO',
      firstName: 'Prueba',
      lastName: 'Tasas',
      nickname: `rates_${tag}`,
    });
    userId = registered.id;
    walletId = registered.wallet.id;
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
    const authenticated = (query = '?base=USD') =>
      request(app)
        .get(`/api/exchange-rates${query}`)
        .set('Authorization', `Bearer ${auth.accessToken}`);
    check(
      'Cuenta y sesión sintéticas creadas sin enviar correo',
      Boolean(userId && walletId && claims.sessionId),
    );
    const fixtureState = await snapshot(pool);

    current = 'consultar y persistir tasas deterministas';
    let concurrentCalls = 0;
    const localService = createExchangeRatesService({
      fetchRates: async (_base, quotes) => {
        concurrentCalls++;
        return sample(quotes);
      },
    });
    const live = await localService.getExchangeRates('USD');
    check(
      'Modo local: Node y PostgreSQL reciben tres tasas deterministas',
      live.rates.length === 3 && concurrentCalls === 1,
    );
    check(
      'Tasas locales positivas con doce decimales y fuente identificada',
      live.provider === 'frankfurter' &&
        live.rates.every((row) => /^\d+\.\d{12}$/.test(row.rate) && Number(row.rate) > 0),
    );
    const persisted = await rateRows();
    check(
      'Tres pares únicos guardados en PostgreSQL',
      persisted.length === 3 &&
        new Set(
          persisted.map(
            (row) => `${row.baseCurrencyCode}/${row.quoteCurrencyCode}/${row.provider}`,
          ),
        ).size === 3,
    );
    const cached = await localService.getExchangeRates('USD');
    check(
      'La caché evita una segunda consulta externa',
      concurrentCalls === 1 && equal(cached, live),
    );
    check('Leer la caché no cambia filas ni fechas', equal(await rateRows(), persisted));
    const attemptsBeforeFetch = fetchGuard.attempts;
    await expire();
    const throughProvider = await getExchangeRates('USD');
    check(
      'Llamada al servicio singleton ejecuta fetch sintético',
      throughProvider.rates.length === 3 && fetchGuard.attempts === attemptsBeforeFetch + 1,
    );
    const publicResponse = await authenticated();
    check(
      'Ruta HTTP real autenticada devuelve las tasas persistidas',
      publicResponse.status === 200 && equal(publicResponse.body.data, throughProvider),
    );
    check(
      'HTTP mantiene no-store y no cambia cookies',
      publicResponse.headers['cache-control'] === 'no-store' &&
        !publicResponse.headers['set-cookie'],
    );
    const afterLive = await snapshot(pool);
    check(
      'Consultar tasas no cambia las otras 14 tablas',
      tables
        .filter((table) => table !== 'ExchangeRate')
        .every((table) => afterLive[table] === fixtureState[table]),
    );

    for (const query of ['', '?base=USD&base=PEN', '?base=USD&extra=1']) {
      const response = await authenticated(query);
      check(
        `HTTP rechaza parámetros incorrectos (${query || 'base ausente'})`,
        response.status === 400 && response.body.error.code === 'VALIDATION_ERROR',
      );
    }
    const anonymous = await request(app).get('/api/exchange-rates?base=USD');
    check(
      'HTTP sin Bearer devuelve 401',
      anonymous.status === 401 && anonymous.headers['cache-control'] === 'no-store',
    );
    await pool.query(`UPDATE "User" SET "isActive"=false WHERE "id"=$1`, [userId]);
    const forbidden = await authenticated();
    check(
      'HTTP devuelve 403 ante una cuenta desactivada',
      forbidden.status === 403 &&
        forbidden.body.error.code === 'ACCOUNT_DISABLED' &&
        forbidden.headers['cache-control'] === 'no-store',
    );
    await pool.query(`UPDATE "User" SET "isActive"=true WHERE "id"=$1`, [userId]);

    current = 'rollback ante fallo de escritura real';
    await expire();
    const beforeFailure = await rateRows();
    await pool.query(`CREATE FUNCTION "${fn}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW."baseCurrencyCode"='USD' AND NEW."quoteCurrencyCode"='COP' THEN
        RAISE EXCEPTION 'Fallo sintético de integración';
      END IF; RETURN NEW; END $$`);
    functionCreated = true;
    await pool.query(
      `CREATE TRIGGER "${trigger}" BEFORE INSERT OR UPDATE ON "ExchangeRate" FOR EACH ROW EXECUTE FUNCTION "${fn}"()`,
    );
    triggerCreated = true;
    const synthetic = createExchangeRatesService({
      fetchRates: async (_base, quotes) => sample(quotes),
    });
    await assert.rejects(synthetic.getExchangeRates('USD'), {
      code: 'RATES_UNAVAILABLE',
      status: 503,
    });
    check('El fallo deliberado en el segundo par devuelve error controlado', true);
    check(
      'Rollback real: todas las tasas conservan el estado anterior',
      equal(await rateRows(), beforeFailure),
    );
    const failureResponse = await authenticated();
    check(
      'HTTP devuelve 503 ante el fallo de persistencia',
      failureResponse.status === 503 && failureResponse.body.error.code === 'RATES_UNAVAILABLE',
    );
    check(
      'HTTP no expone el detalle privado del fallo',
      !failureResponse.text.includes('Fallo sintético'),
    );
    check(
      'El fallo HTTP también revierte el conjunto completo',
      equal(await rateRows(), beforeFailure),
    );
    await dropFailure();

    current = 'rollback ante fallo en la tercera escritura';
    const beforeThird = await rateRows();
    await pool.query(`CREATE FUNCTION "${fn}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW."baseCurrencyCode"='USD' AND NEW."quoteCurrencyCode"='PEN' THEN
        RAISE EXCEPTION 'Fallo sintético de tercera escritura';
      END IF; RETURN NEW; END $$`);
    functionCreated = true;
    await pool.query(
      `CREATE TRIGGER "${trigger}" BEFORE INSERT OR UPDATE ON "ExchangeRate" FOR EACH ROW EXECUTE FUNCTION "${fn}"()`,
    );
    triggerCreated = true;
    await assert.rejects(synthetic.getExchangeRates('USD'), {
      code: 'RATES_UNAVAILABLE',
      status: 503,
    });
    check('La tercera escritura deliberada devuelve error controlado', true);
    check(
      'Rollback real: la tercera escritura no deja conjuntos parciales',
      equal(await rateRows(), beforeThird),
    );
    await dropFailure();

    const failingProvider = createExchangeRatesService({
      fetchRates: async () => {
        throw new Error('Proveedor sintético no disponible');
      },
    });
    await assert.rejects(failingProvider.getExchangeRates('USD'), { code: 'RATES_UNAVAILABLE' });
    check(
      'Un proveedor fallido no permite servir la caché vencida',
      equal(await rateRows(), beforeFailure),
    );
    const refreshed = await synthetic.getExchangeRates('USD');
    check(
      'Tras retirar el fallo se recupera y actualiza el conjunto',
      refreshed.rates.length === 3 && refreshed.rates.every((row) => row.rate === '2.500000000000'),
    );

    current = 'precisión decimal en PostgreSQL';
    await expire();
    const precise = createExchangeRatesService({
      fetchRates: async (_base, quotes) =>
        sample(quotes, new Date(), {
          ARS: '999999999999.999999999999',
          COP: '0.000000000001',
        }),
    });
    const precision = await precise.getExchangeRates('USD');
    const exact = (
      await pool.query(
        `SELECT "quoteCurrencyCode", "rate"::text AS rate FROM "ExchangeRate" ORDER BY "quoteCurrencyCode"`,
      )
    ).rows;
    check(
      'PostgreSQL conserva el máximo Decimal(24,12)',
      exact.find((row) => row.quoteCurrencyCode === 'ARS').rate === '999999999999.999999999999',
    );
    check(
      'PostgreSQL conserva la mínima tasa positiva de doce decimales',
      exact.find((row) => row.quoteCurrencyCode === 'COP').rate === '0.000000000001',
    );
    check(
      'La serialización del servicio conserva ambos valores exactos',
      precision.rates.find((row) => row.quoteCurrencyCode === 'ARS').rate ===
        exact.find((row) => row.quoteCurrencyCode === 'ARS').rate &&
        precision.rates.find((row) => row.quoteCurrencyCode === 'COP').rate === '0.000000000001',
    );

    current = 'reglas de monedas activas';
    await pool.query(`UPDATE "Currency" SET "active"=false WHERE "code"='COP'`);
    const withoutCop = await getExchangeRates('USD');
    check(
      'La moneda inactiva no se devuelve aunque conserve su tasa',
      !withoutCop.rates.some((row) => row.quoteCurrencyCode === 'COP') &&
        (await rateRows()).length === 3,
    );
    await pool.query(`UPDATE "Currency" SET "active"=false WHERE "code"<>'USD'`);
    const empty = await authenticated();
    check(
      'Con una sola moneda activa HTTP devuelve 200 y lista vacía',
      empty.status === 200 && empty.body.data.rates.length === 0,
    );
    await pool.query(`UPDATE "Currency" SET "active"=false WHERE "code"='USD'`);
    const inactive = await authenticated();
    check(
      'La moneda base inactiva devuelve VALIDATION_ERROR',
      inactive.status === 400 && inactive.body.error.code === 'VALIDATION_ERROR',
    );
    await restoreCurrencies();
    const alternateBase = await getExchangeRates('PEN');
    check(
      'PEN como base devuelve exactamente tres tasas y excluye PEN',
      alternateBase.baseCurrencyCode === 'PEN' &&
        alternateBase.rates.length === 3 &&
        alternateBase.rates
          .map((row) => row.quoteCurrencyCode)
          .sort()
          .join() === 'ARS,COP,USD' &&
        !alternateBase.rates.some((row) => row.quoteCurrencyCode === 'PEN'),
    );

    current = 'concurrencia en un proceso';
    await expire();
    let localCalls = 0;
    const shared = createExchangeRatesService({
      fetchRates: async (_base, quotes) => {
        localCalls++;
        await new Promise((resolve) => setTimeout(resolve, 150));
        return sample(quotes);
      },
    });
    const simultaneous = await Promise.all(
      Array.from({ length: 8 }, () => shared.getExchangeRates('USD')),
    );
    check(
      'Ocho solicitudes del proceso comparten una única actualización',
      localCalls === 1 && simultaneous.every((result) => equal(result, simultaneous[0])),
    );

    current = 'concurrencia entre procesos independientes';
    await expire();
    let distributedCalls = 0;
    const createWorker = () => {
      const child = fork(fileURLToPath(import.meta.url), [workerArg], {
        cwd: project,
        env: {
          NODE_ENV: 'test',
          INITIAL_USD_BALANCE: '100.00',
          DATABASE_URL: process.env.DATABASE_URL,
          DIRECT_URL: process.env.DIRECT_URL,
          PORT: '3000',
          FRONTEND_URL: 'http://localhost:5173',
          DOTENV_CONFIG_PATH: process.env.DOTENV_CONFIG_PATH,
          DOTENV_CONFIG_QUIET: 'true',
          AWS_EC2_METADATA_DISABLED: 'true',
          TZ: 'UTC',
          [workerTokenName]: workerToken,
        },
        execArgv: ['--import', 'tsx'],
        silent: true,
      });
      children.add(child);
      child.stdout?.resume();
      child.stderr?.resume();
      let result;
      let readyResolve;
      let readyReject;
      const ready = new Promise((resolve, reject) => {
        readyResolve = resolve;
        readyReject = reject;
      });
      const done = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('El proceso excedió el tiempo'));
        }, 25000);
        child.on('message', (message) => {
          if (message.type === 'ready') readyResolve();
          if (message.type === 'provider') distributedCalls++;
          if (message.type === 'done') result = message.result;
        });
        child.on('error', (error) => {
          clearTimeout(timer);
          readyReject(error);
          reject(error);
        });
        child.on('exit', (code) => {
          clearTimeout(timer);
          children.delete(child);
          if (code === 0 && result) resolve(result);
          else {
            const error = new Error('El proceso no completó la comprobación');
            readyReject(error);
            reject(error);
          }
        });
      });
      done.catch(() => {});
      ready.catch(() => {});
      return { child, ready, done };
    };
    const workers = [createWorker(), createWorker()];
    await Promise.all(workers.map((item) => item.ready));
    workers.forEach((item) => item.child.send({ type: 'go', token: workerToken }));
    const distributed = await Promise.all(workers.map((item) => item.done));
    check(
      'Dos procesos independientes comparten una sola consulta al proveedor sintético',
      distributedCalls === 1,
    );
    check(
      'Ambos procesos reciben exactamente el conjunto confirmado',
      equal(distributed[0], distributed[1]),
    );
    check(
      'La concurrencia conserva tres pares USD únicos',
      (await rateRows()).filter((row) => row.baseCurrencyCode === 'USD').length === 3,
    );

    current = 'límite real de espera por bloqueo';
    const blocker = await pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT pg_advisory_xact_lock(1937012068,1)');
      let blockedCalls = 0;
      const blocked = createExchangeRatesService({
        fetchRates: async (_base, quotes) => {
          blockedCalls++;
          return sample(quotes);
        },
      });
      const start = Date.now();
      await assert.rejects(blocked.getExchangeRates('USD'), { code: 'RATES_UNAVAILABLE' });
      check(
        'La contención real termina con error controlado en un tiempo acotado',
        Date.now() - start >= 5000 && Date.now() - start < 13000 && blockedCalls === 0,
      );
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
    check(
      'El servicio vuelve a funcionar al liberar el bloqueo',
      (await getExchangeRates('USD')).rates.length === 3,
    );

    current = 'autenticación con datos reales';
    await pool.query(`UPDATE "User" SET "isActive"=false WHERE "id"=$1`, [userId]);
    const disabled = await authenticated();
    check(
      'La cuenta desactivada en PostgreSQL no accede a tasas',
      disabled.status === 403 && disabled.body.error.code === 'ACCOUNT_DISABLED',
    );
    await pool.query(`UPDATE "User" SET "isActive"=true WHERE "id"=$1`, [userId]);
    await pool.query(`UPDATE "AuthSession" SET "revokedAt"=CURRENT_TIMESTAMP WHERE "id"=$1`, [
      claims.sessionId,
    ]);
    const revoked = await authenticated();
    check('La sesión revocada en PostgreSQL no accede a tasas', revoked.status === 401);
  } catch {
    failed = true;
    console.error(`Comprobación interrumpida en: ${current}. No se muestran datos privados.`);
  } finally {
    let workersStopped = true;
    try {
      await Promise.all(
        [...children].map(
          (child) =>
            new Promise((resolve, reject) => {
              if (child.exitCode !== null || child.signalCode !== null) return resolve();
              const timer = setTimeout(() => reject(new Error('Proceso todavía activo')), 5000);
              child.once('exit', () => {
                clearTimeout(timer);
                resolve();
              });
              child.kill();
            }),
        ),
      );
    } catch {
      workersStopped = false;
    }
    try {
      if (!workersStopped) throw new Error('No se confirmó la parada de los procesos de prueba');
      if (fixtureOwnership) {
        await dropFailure();
        await restoreCurrencies();
        const ownedIds = (
          await pool.query(
            `SELECT "id" FROM "ExchangeRate" WHERE "provider"='frankfurter' AND "baseCurrencyCode"=ANY($1::text[])`,
            [codes],
          )
        ).rows.map((row) => row.id);
        if (ownedIds.length)
          await pool.query(`DELETE FROM "ExchangeRate" WHERE "id"=ANY($1::text[])`, [ownedIds]);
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
          'Limpieza final: las 15 tablas coinciden exactamente con su estado inicial',
          equal(await snapshot(pool), initial),
        );
        const extra = await pool.query(
          `SELECT count(*)::integer AS count FROM pg_proc WHERE proname=$1`,
          [fn],
        );
        check('La función auxiliar de fallo fue eliminada', extra.rows[0].count === 0);
      }
    } catch {
      failed = true;
      console.error('La limpieza necesita revisión. Conserva la instancia y no repitas la prueba.');
    }
    await prisma.$disconnect();
    await pool.end();
  }
  console.log(
    `Comprobaciones aprobadas: ${passed}. Resultado: ${failed ? 'REQUIERE REVISIÓN' : 'CORRECTO'}.`,
  );
  return failed ? 1 : 0;
}

try {
  if (process.argv[2] === workerArg) {
    await worker();
    process.exit(0);
  }

  const mode = parseMode(process.argv);

  if (mode === '--check-only') {
    inspectFiles();
    console.log('Revisión estática completada sin PostgreSQL ni proveedor externo.');
  } else if (mode === '--run-live') {
    throw new Error('run-live está preparado, pero no está autorizado en esta intervención.');
  } else {
    inspectFiles();
  }

  const status = mode === '--run-local' ? await main() : 0;
  await new Promise((resolve) => process.stdout.write('', resolve));
  process.exit(status);
} catch {
  console.error('No se pudo completar la comprobación; se omitieron los detalles privados.');
  process.exit(1);
}
