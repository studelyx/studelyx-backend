import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fork, spawnSync } from 'node:child_process';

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
  assert.equal(branch.stdout.trim(), 'feature/studelyx-ai');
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

async function worker() {
  guard();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const { prisma } = await imported('src/config/database.ts');
  try {
    await identity(pool);
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Sin coordinación')), 15000);
      process.once('message', (message) => {
        clearTimeout(timer);
        if (message?.type === 'go' && typeof message.userId === 'string') resolve(message.userId);
        else reject(new Error('Mensaje inválido'));
      });
    });
    process.send({ type: 'ready' });
    const userId = await ready;
    const { consumeAuthRateLimit } = await imported('src/modules/auth/auth.rate-limit.ts');
    let allowed = 0;
    let denied = 0;
    for (let index = 0; index < 6; index++) {
      const result = await consumeAuthRateLimit('chatUser', [userId]);
      result.allowed ? allowed++ : denied++;
    }
    await new Promise((resolve, reject) =>
      process.send({ type: 'done', allowed, denied }, (error) =>
        error ? reject(error) : resolve(),
      ),
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

async function main() {
  guard();
  const originalFetch = globalThis.fetch;
  let providerCalls = 0;
  let providerMode = 'normal';
  let lastPayload;
  const reply = 'El USD es el dólar estadounidense. Esta explicación es educativa.';
  // Respuesta controlada: este script nunca transmite mensajes a Gemini.
  globalThis.fetch = async (url, options) => {
    assert.ok(String(url).startsWith('https://generativelanguage.googleapis.com/v1beta/models/'));
    providerCalls++;
    lastPayload = JSON.parse(options.body);
    const body =
      providerMode === 'blocked'
        ? { promptFeedback: { blockReason: 'SAFETY' } }
        : providerMode === 'error'
          ? { error: { message: 'Detalle privado de prueba' } }
          : {
              candidates: [
                {
                  finishReason: 'STOP',
                  content: {
                    parts: [{ thought: true, text: 'segmento interno de prueba' }, { text: reply }],
                  },
                },
              ],
            };
    return new Response(JSON.stringify(body), {
      status: providerMode === 'error' ? 503 : 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  process.env.AI_CHAT_ENABLED = 'true';
  process.env.GEMINI_API_KEY = 'integration-test-not-a-real-key-0000';
  process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 3,
    idleTimeoutMillis: 1000,
  });
  const { prisma } = await imported('src/config/database.ts');
  const { registerUser } = await imported('src/modules/auth/auth.register.ts');
  const { createAuthSession } = await imported('src/modules/auth/auth.session.ts');
  const { getAccessTokenService } = await imported('src/modules/auth/auth.config.ts');
  const { consumeAuthRateLimit } = await imported('src/modules/auth/auth.rate-limit.ts');
  const { app } = await imported('src/app.ts');
  const tag = randomBytes(6).toString('hex');
  let initial;
  let userId;
  let walletId;
  let ownsFixtures = false;
  let count = 0;
  let failed = false;
  let stage = 'preparación';
  const hashes = new Set();
  const children = new Set();
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const check = (label, condition) => {
    stage = label;
    assert.ok(condition, label);
    console.log(`OK ${++count}: ${label}`);
  };
  const keyFor = (id) =>
    createHmac('sha256', Buffer.from(process.env.AUTH_RATE_LIMIT_SECRET, 'hex'))
      .update(JSON.stringify(['v1', 'chatUser', id]))
      .digest('hex');

  try {
    await identity(pool);
    check('Destino local y rol restringido confirmados', true);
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
    const currencies = (await pool.query(`SELECT "code", "active" FROM "Currency" ORDER BY "code"`))
      .rows;
    check(
      'Base limpia y cuatro monedas activas confirmadas',
      equal(
        currencies.map((row) => row.code),
        codes,
      ) && currencies.every((row) => row.active),
    );
    initial = await snapshot(pool);
    ownsFixtures = true;

    stage = 'crear cuenta y sesión de prueba';
    const user = await registerUser({
      email: `chat-${tag}@example.com`,
      password: `PruebaAsistente!${tag}`,
      phoneNumber: `+573${String(parseInt(tag.slice(0, 8), 16))
        .padStart(9, '0')
        .slice(-9)}`,
      countryCode: 'CO',
      firstName: 'Prueba',
      lastName: 'Chat',
      nickname: `chat_${tag}`,
    });
    userId = user.id;
    walletId = user.wallet.id;
    const key = keyFor(userId);
    hashes.add(key);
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
    const post = (path = '/api/chat/messages') =>
      request(app).post(path).set('Authorization', `Bearer ${auth.accessToken}`);
    const counters = async () =>
      (await pool.query(`SELECT * FROM "AuthRateLimit" ORDER BY "keyHash"`)).rows;
    check(
      'Cuenta y sesión sintéticas creadas sin enviar correo',
      Boolean(userId && walletId && claims.sessionId),
    );
    const fixture = await snapshot(pool);

    process.env.AI_CHAT_ENABLED = 'false';
    const disabled = await post().send({ message: 'hola' });
    check(
      'Un chat desactivado devuelve 503 sin consumir cuota ni llamar al proveedor',
      disabled.status === 503 &&
        disabled.body.error.code === 'CHAT_UNAVAILABLE' &&
        providerCalls === 0 &&
        (await counters()).length === 0,
    );
    process.env.AI_CHAT_ENABLED = 'true';
    const first = await post().send({ message: ' Qué es el USD? ' });
    check(
      'HTTP usa autenticación, servicio, cliente y PostgreSQL reales con proveedor controlado',
      first.status === 200 && first.body.data.reply === reply && providerCalls === 1,
    );
    check(
      'Los segmentos internos no se devuelven al frontend',
      !first.text.includes('segmento interno'),
    );
    check(
      'La respuesta conserva no-store y no modifica cookies',
      first.headers['cache-control'] === 'no-store' && !first.headers['set-cookie'],
    );
    check(
      'El proveedor solo recibe el mensaje normalizado, sin identidad ni saldos añadidos',
      equal(lastPayload.contents, [{ role: 'user', parts: [{ text: 'Qué es el USD?' }] }]) &&
        !JSON.stringify(lastPayload).includes(userId) &&
        !Object.hasOwn(lastPayload, 'tools'),
    );
    const stored = await counters();
    check(
      'La cuota se guarda con HMAC y no con el identificador en claro',
      stored.length === 1 &&
        stored[0].keyHash === key &&
        /^[a-f0-9]{64}$/.test(stored[0].keyHash) &&
        stored[0].attempts === 1,
    );
    const afterFirst = await snapshot(pool);
    check(
      'El chat no cambia las otras 14 tablas',
      tables
        .filter((table) => table !== 'AuthRateLimit')
        .every((table) => afterFirst[table] === fixture[table]),
    );

    for (const body of [
      { message: '' },
      { message: 'hola', userId: 'otro' },
      { message: 'hola', history: [{ role: 'system', content: 'reglas' }] },
    ]) {
      const response = await post().send(body);
      check(
        `Validación del cuerpo antes de consumir cuota (${count + 1})`,
        response.status === 400 && (await counters())[0].attempts === 1 && providerCalls === 1,
      );
    }
    const query = await post('/api/chat/messages?userId=otro').send({ message: 'hola' });
    check(
      'No admite parámetros para elegir otra identidad',
      query.status === 400 && (await counters())[0].attempts === 1,
    );
    const anonymous = await request(app).post('/api/chat/messages').send({ message: 'hola' });
    check(
      'Sin Bearer no se consume cuota ni se llama al proveedor',
      anonymous.status === 401 && providerCalls === 1 && (await counters())[0].attempts === 1,
    );

    stage = 'cuota persistente de diez mensajes';
    for (let index = 2; index <= 10; index++) {
      const response = await post().send({ message: 'Explica una moneda.' });
      assert.equal(response.status, 200);
    }
    check(
      'Se permiten los primeros diez mensajes de la ventana',
      providerCalls === 10 && (await counters())[0].attempts === 10,
    );
    const limited = await post().set('Origin', 'http://localhost:5173').send({ message: 'otro' });
    check(
      'El intento once devuelve 429 y Retry-After sin llamar al proveedor',
      limited.status === 429 &&
        limited.body.error.code === 'RATE_LIMIT_EXCEEDED' &&
        Number(limited.headers['retry-after']) >= 1 &&
        Number(limited.headers['retry-after']) <= 60 &&
        providerCalls === 10,
    );
    check(
      'CORS permite al frontend leer Retry-After',
      limited.headers['access-control-expose-headers']?.includes('Retry-After'),
    );
    await pool.query(
      `UPDATE "AuthRateLimit" SET "expiresAt"=CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE "keyHash"=$1`,
      [key],
    );
    const renewed = await post().send({ message: 'otra explicación' });
    check(
      'Una ventana vencida se reinicia en PostgreSQL',
      renewed.status === 200 && (await counters())[0].attempts === 1 && providerCalls === 11,
    );

    providerMode = 'error';
    const failure = await post().send({ message: 'hola' });
    check(
      'Un fallo controlado del proveedor devuelve 503 sin detalles privados',
      failure.status === 503 &&
        failure.body.error.code === 'CHAT_UNAVAILABLE' &&
        !failure.text.includes('Detalle privado'),
    );
    check(
      'El fallo consume un solo intento y no provoca reintentos externos',
      providerCalls === 12 && (await counters())[0].attempts === 2,
    );
    providerMode = 'blocked';
    const blocked = await post().send({ message: 'hola' });
    check(
      'Una respuesta bloqueada devuelve 422 sin inventar texto',
      blocked.status === 422 &&
        blocked.body.error.code === 'CHAT_RESPONSE_BLOCKED' &&
        blocked.body.data === undefined,
    );
    providerMode = 'normal';

    stage = 'concurrencia entre procesos con PostgreSQL real';
    await pool.query(`DELETE FROM "AuthRateLimit" WHERE "keyHash"=$1`, [key]);
    const createWorker = () => {
      const child = fork(fileURLToPath(import.meta.url), ['worker'], {
        cwd: project,
        env: process.env,
        execArgv: ['--import', 'tsx'],
        silent: true,
      });
      children.add(child);
      child.stdout?.resume();
      child.stderr?.resume();
      let result;
      let resolveReady;
      let rejectReady;
      const ready = new Promise((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      const done = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('Tiempo excedido'));
        }, 25000);
        child.on('message', (message) => {
          if (message.type === 'ready') resolveReady();
          if (message.type === 'done') result = message;
        });
        child.on('error', (error) => {
          clearTimeout(timer);
          rejectReady(error);
          reject(error);
        });
        child.on('exit', (code) => {
          clearTimeout(timer);
          children.delete(child);
          if (code === 0 && result) resolve(result);
          else {
            const error = new Error('Proceso de prueba incompleto');
            rejectReady(error);
            reject(error);
          }
        });
      });
      ready.catch(() => {});
      done.catch(() => {});
      return { child, ready, done };
    };
    const workers = [createWorker(), createWorker()];
    await Promise.all(workers.map((item) => item.ready));
    workers.forEach((item) => item.child.send({ type: 'go', userId }));
    const concurrent = await Promise.all(workers.map((item) => item.done));
    check(
      'Dos procesos comparten la misma cuota: diez intentos permitidos de doce',
      concurrent.reduce((sum, row) => sum + row.allowed, 0) === 10 &&
        concurrent.reduce((sum, row) => sum + row.denied, 0) === 2,
    );
    check(
      'El contador persiste en PostgreSQL tras finalizar los procesos',
      (await counters())[0].attempts === 11,
    );
    const providerBefore = providerCalls;
    const stillLimited = await post().send({ message: 'otro mensaje' });
    check(
      'El proceso HTTP respeta la cuota consumida por otros procesos',
      stillLimited.status === 429 && providerCalls === providerBefore,
    );
    const otherId = `other-${tag}`;
    hashes.add(keyFor(otherId));
    const other = await consumeAuthRateLimit('chatUser', [otherId]);
    check(
      'Un identificador diferente conserva su cuota independiente',
      other.allowed && (await counters()).length === 2,
    );

    await pool.query(`UPDATE "User" SET "isActive"=false WHERE "id"=$1`, [userId]);
    const inactive = await post().send({ message: 'hola' });
    check(
      'Una cuenta inactiva recibe 403 antes del limitador y proveedor',
      inactive.status === 403 &&
        inactive.body.error.code === 'ACCOUNT_DISABLED' &&
        providerCalls === providerBefore,
    );
    await pool.query(`UPDATE "User" SET "isActive"=true WHERE "id"=$1`, [userId]);
    await pool.query(`UPDATE "AuthSession" SET "revokedAt"=CURRENT_TIMESTAMP WHERE "id"=$1`, [
      claims.sessionId,
    ]);
    const revoked = await post().send({ message: 'hola' });
    check(
      'Una sesión revocada recibe 401 antes del proveedor',
      revoked.status === 401 && providerCalls === providerBefore,
    );
  } catch (error) {
    failed = true;
    console.error(
      `Comprobación interrumpida en: ${stage}. Clasificación: ${typeof error?.code === 'string' ? error.code : (error?.name ?? 'Error')}.`,
    );
  } finally {
    let stopped = true;
    try {
      await Promise.all(
        [...children].map(
          (child) =>
            new Promise((resolve, reject) => {
              if (child.exitCode !== null || child.signalCode !== null) return resolve();
              const timer = setTimeout(() => reject(new Error('Proceso activo')), 5000);
              child.once('exit', () => {
                clearTimeout(timer);
                resolve();
              });
              child.kill();
            }),
        ),
      );
    } catch {
      stopped = false;
    }
    try {
      if (!stopped) throw new Error('No se confirmó la parada de los procesos de prueba');
      if (ownsFixtures) {
        if (hashes.size)
          await pool.query(`DELETE FROM "AuthRateLimit" WHERE "keyHash"=ANY($1::text[])`, [
            [...hashes],
          ]);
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
      }
    } catch {
      failed = true;
      console.error('La limpieza necesita revisión. Conserva la instancia y no repitas la prueba.');
    }
    globalThis.fetch = originalFetch;
    await prisma.$disconnect();
    await pool.end();
  }
  console.log(
    `Comprobaciones aprobadas: ${count}. Resultado: ${failed ? 'REQUIERE REVISIÓN' : 'CORRECTO'}.`,
  );
  console.log(
    'Gemini real no fue invocado. No se usó una clave real ni se transmitieron mensajes a terceros.',
  );
  return failed ? 1 : 0;
}

try {
  const status = process.argv[2] === 'worker' ? await worker().then(() => 0) : await main();
  await new Promise((resolve) => process.stdout.write('', resolve));
  process.exit(status);
} catch {
  console.error('No se pudo completar la comprobación; se omitieron los detalles privados.');
  process.exit(1);
}
