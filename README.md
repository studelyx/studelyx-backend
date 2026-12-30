# Studelyx Backend

API REST de Studelyx Wallet, una billetera educativa multidivisa. Los saldos y las operaciones
son simulados. El backend gestiona la autenticación, los datos del usuario y la creación de su
billetera. El frontend accede a estos recursos a través de la API.

## Stack y versiones

El equipo validó Node.js 24.19.0, npm 11.17.0, Prisma 7.10.1 y AWS SDK para SES 3.1197.0.
El archivo `package-lock.json` fija las versiones de las dependencias.

- **API** — TypeScript 7.1.2, Express 5.3.0 y Zod 4.6.7.
- **Persistencia** — PostgreSQL, Prisma Client y adaptador PostgreSQL 7.10.1, pg 8.23.1.
- **Autenticación y correo** — Argon2 0.45.3, jsonwebtoken 9.0.3 y `@aws-sdk/client-ses` 3.1197.0.
- **Desarrollo y calidad** — tsx 4.23.16, Vitest 5.1.2, Supertest 7.3.2, Prettier 3.10.3 y
  Redocly CLI 2.99.0.

## Requisitos previos

- Git y las versiones indicadas de Node.js y npm.
- PostgreSQL local con una base aislada para levantar la API y reproducir las pruebas funcionales.
- Para enviar correos reales, acceso autorizado a AWS SES y un remitente verificado en la región elegida.

## Clonación e instalación

Ejecuta los comandos desde Git Bash. Para reproducir la instalación, usa `npm ci` con el archivo
de bloqueo de la revisión que vas a validar.

```bash
git clone --branch develop https://github.com/studelyx/studelyx-backend.git
cd studelyx-backend
npm ci
```

## Variables de entorno

Crea `.env` a partir de la [plantilla](.env.example) solo si todavía no existe.

```bash
if [ ! -e .env ]; then
  cp .env.example .env
fi
```

Completa la configuración local sin publicar credenciales, enlaces de acceso ni secretos en Git.
Usa secretos aleatorios e independientes para JWT y los límites de solicitudes.

| Variable                                     | Uso                                                                                                                                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                   | `development`, `test` o `production`. Por defecto, `development`.                                                                                                                           |
| `PORT`                                       | Puerto HTTP. Por defecto, `3000`.                                                                                                                                                           |
| `FRONTEND_URL`                               | Origen del frontend, sin ruta, parámetros ni fragmento. HTTPS explícito en producción.                                                                                                      |
| `DATABASE_URL`                               | Conexión PostgreSQL de la aplicación y del seed.                                                                                                                                            |
| `DIRECT_URL`                                 | Conexión de Prisma para las migraciones.                                                                                                                                                    |
| `JWT_ACCESS_SECRET`                          | Secreto de firma de al menos 32 bytes UTF-8.                                                                                                                                                |
| `AUTH_RATE_LIMIT_SECRET`                     | Clave HMAC de 64 caracteres hexadecimales en minúsculas.                                                                                                                                    |
| `INITIAL_USD_BALANCE`                        | Saldo ficticio no negativo, hasta 12 dígitos enteros y 2 decimales. La plantilla establece 100.00 USD, modificables mediante configuración. Sin valor predeterminado interno en el backend. |
| `AWS_REGION`, `SES_FROM_EMAIL`               | Región y remitente autorizado de SES.                                                                                                                                                       |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Solo si el entorno suministra credenciales de AWS por variables.                                                                                                                            |

En desarrollo y pruebas, el origen predeterminado es `http://localhost:5173`.
Usa el mismo nombre de host para el frontend y la API local para mantener el ámbito de las cookies.

## PostgreSQL, Prisma y monedas

El [esquema](prisma/schema.prisma) define los modelos. La [configuración de Prisma](prisma7.config.ts)
indica dónde están las [migraciones](prisma/migrations/) y cómo ejecutar el [seed](prisma/seed.ts).

Valida el esquema y genera el cliente en `src/generated/prisma` antes de iniciar la aplicación,
comprobar tipos o ejecutar las pruebas. Repite la generación cuando cambie el esquema.

```bash
npx --no-install prisma validate --config prisma7.config.ts
npx --no-install prisma generate --config prisma7.config.ts
```

**Solo para una base local aislada.** Antes de aplicar las migraciones versionadas y cargar
las monedas, confirma que `DIRECT_URL` y `DATABASE_URL` apuntan a la misma base local en UTC.
Estos comandos escriben en PostgreSQL. Evita ejecutarlos en entornos compartidos.

```bash
npx --no-install prisma migrate deploy --config prisma7.config.ts &&
  npx --no-install prisma migrate status --config prisma7.config.ts &&
  npx --no-install prisma db seed --config prisma7.config.ts
```

El registro requiere USD, PEN, ARS y COP activas. El seed crea o actualiza las monedas y conserva
el estado de actividad de las existentes. Al registrar una cuenta, la API crea la billetera con
el saldo configurado en USD y los otros tres balances en cero.

En entornos compartidos, usa TLS con validación de certificado, sesiones en UTC y roles con
privilegios mínimos. Mantén deshabilitada la Data API de Supabase y coordina los cambios con el equipo.

## Desarrollo y validación

Desde la raíz del repositorio, ejecuta `npm run dev` para iniciar la API con recarga automática.
El servidor local usa por defecto `http://localhost:3000`.

| Comando                    | Función                                                    |
| -------------------------- | ---------------------------------------------------------- |
| `npm run dev`              | Inicia el servidor en desarrollo con tsx.                  |
| `npm run build`            | Compila TypeScript en `dist/`.                             |
| `npm start`                | Ejecuta el servidor compilado.                             |
| `npm run typecheck`        | Comprueba los tipos de la aplicación sin generar archivos. |
| `npm run typecheck:seed`   | Comprueba los tipos del seed de monedas.                   |
| `npm run typecheck:all`    | Incluye aplicación, pruebas, scripts y configuración.      |
| `npm test`                 | Ejecuta una vez la suite de Vitest.                        |
| `npm run test:watch`       | Ejecuta Vitest en modo interactivo.                        |
| `npm run format:check`     | Comprueba el formato con Prettier.                         |
| `npm run format`           | Aplica el formato y modifica los archivos incluidos.       |
| `npm run validate:openapi` | Valida el contrato OpenAPI con Redocly CLI.                |

Para validar OpenAPI sin telemetría desde Git Bash, ejecuta
`REDOCLY_TELEMETRY=off npm run validate:openapi`.

**Pruebas automatizadas.** Vitest y Supertest comprueban la lógica y los contratos HTTP con
servicios simulados.

**Validaciones funcionales manuales.** Los scripts externos utilizan la aplicación y PostgreSQL
reales con datos sintéticos y SES simulado. Requieren una base local aislada porque crean y
eliminan registros y adquieren bloqueos. Se ejecutan por separado de `npm test`. El informe técnico
externo en PDF cubrirá la preparación de PostgreSQL y las alternativas de reproducción.

El script `scripts/send-test-email.ts` realiza un envío real mediante SES. Úsalo únicamente con
un destinatario autorizado.

### Integración continua

El [workflow de GitHub Actions](.github/workflows/ci.yml) se activa en pull requests hacia
`develop` y `main`. Audita las dependencias, valida el esquema de Prisma, genera el cliente y
comprueba el formato, OpenAPI y los tipos. También ejecuta las pruebas automatizadas y compila
el backend. Las validaciones manuales con PostgreSQL quedan fuera de CI. El workflow no usa
bases de datos compartidas ni credenciales reales de AWS y no realiza despliegues.

## Endpoints implementados

| Método | Ruta                            | Función                                                         |
| ------ | ------------------------------- | --------------------------------------------------------------- |
| GET    | `/api/health`                   | Comprueba que la API responde.                                  |
| POST   | `/api/auth/register`            | Crea la cuenta y la billetera e intenta enviar la verificación. |
| POST   | `/api/auth/login`               | Inicia una sesión.                                              |
| POST   | `/api/auth/verify-email`        | Verifica el correo mediante un enlace.                          |
| POST   | `/api/auth/resend-verification` | Solicita otro enlace de verificación.                           |
| POST   | `/api/auth/forgot-password`     | Solicita un enlace de recuperación.                             |
| POST   | `/api/auth/reset-password`      | Restablece la contraseña y revoca las sesiones anteriores.      |
| POST   | `/api/auth/refresh`             | Rota el refresh token y renueva el acceso.                      |
| POST   | `/api/auth/logout`              | Revoca la sesión identificada.                                  |
| GET    | `/api/auth/me`                  | Consulta los datos del usuario autenticado.                     |
| GET    | `/api/exchange-rates?base=USD`  | Consulta tasas de referencia entre monedas activas.             |
| POST   | `/api/conversions`              | Calcula una equivalencia sin modificar saldos.                  |

## Contrato de la API

[OpenAPI 3.1](docs/api/openapi.yaml) es el contrato principal para integrar el frontend.
Consulta allí los cuerpos JSON, las respuestas, las cabeceras, los requisitos de autenticación
y los límites por operación. Para gestionar errores, utiliza el estado HTTP y `error.code`.
Ante un HTTP 429, respeta el tiempo indicado en `Retry-After`.

## Seguridad y sesiones

- El registro, el login y el restablecimiento requieren Unicode válido y entre 15 y 128 puntos
  de código después de normalizar a NFC. Se conservan los espacios y se distinguen mayúsculas
  y minúsculas. No se exige una combinación de tipos de caracteres.
- Las contraseñas locales se protegen con Argon2id, 65 536 KiB de memoria, 3 iteraciones,
  paralelismo 1, salida de 32 bytes y una sal aleatoria generada por la biblioteca.
- Solo al crear o restablecer una contraseña se consulta la [lista local](src/modules/auth/auth.password-blocklist.ts)
  mediante SHA-256 de la cadena completa en NFC. La huella de consulta se descarta.
  Las 190 entradas de NCSC y las 8 contextuales cubren una parte de las contraseñas
  previsibles. La lista podrá ampliarse en el futuro.
- El registro, la verificación y el restablecimiento no inician sesión automáticamente.
  Los enlaces duran 30 minutos. Completar la operación invalida los demás enlaces pendientes
  del mismo tipo para esa cuenta.
- El JWT de acceso dura 15 minutos. Envía `Authorization: Bearer <accessToken>` en las rutas
  protegidas. El backend comprueba que la sesión asociada siga activa.
- La sesión dura como máximo siete días. La cookie `studelyx_refresh` utiliza `HttpOnly`,
  `SameSite=Lax`, `Path=/api/auth` y `Secure` en producción. El backend almacena el hash del
  refresh token y lo rota en cada renovación sin ampliar la duración de la sesión.
- Usa `credentials: 'include'` en login, refresh y logout. Las operaciones mediante cookie
  requieren el origen autorizado. Coordina una sola renovación por sesión, incluso entre
  pestañas, porque reutilizar un refresh token consumido revoca la sesión.
- El logout prioriza la cookie y admite Bearer si la cookie está ausente. Tras restablecer
  la contraseña, descarta el acceso anterior y solicita un nuevo login.

## Estado del proyecto

Auth & Users incluye registro, verificación de correo, recuperación de contraseña y gestión
de sesiones. Quedan pendientes Google OAuth y las reglas de completitud del perfil.
Antes del despliegue, valida las cookies y la identificación de IP con los dominios y proxies
definitivos. El equipo integra los cambios en `develop` mediante pull requests.

## Tasas de cambio: S1-08

Endpoint implementado:

GET /api/exchange-rates?base=USD

Utiliza Frankfurter v2 para consultar tasas de referencia entre
USD, COP, PEN y ARS. No son cotizaciones de mercado en tiempo real.

### Acceso y respuesta

- Requiere Bearer JWT, sesión vigente, cuenta activa y correo verificado.
- La moneda base es obligatoria y debe estar activa.
- Rechaza parámetros desconocidos, repetidos o con estructuras inválidas.
- Devuelve las demás monedas activas, ordenadas por código.
- Las tasas se representan como texto con doce decimales.
- Incluye la fuente y las fechas de referencia, obtención y vencimiento.
- Todas las respuestas de esta ruta llevan Cache-Control: no-store.

### Proveedor y persistencia

- Utiliza una dirección fija y rechaza redirecciones.
- Cancela solicitudes al proveedor que superen cinco segundos.
- Limita el cuerpo de respuesta del proveedor a 64 KiB.
- Conserva el texto numérico del JSON antes de normalizarlo.
- Normaliza a doce decimales mediante ROUND_HALF_UP.
- Reutiliza las tasas vigentes de ExchangeRate.
- La caché dura como máximo una hora.
- Admite fechas de referencia de hasta siete días anteriores al día UTC actual.
- Leer la caché no renueva sus fechas.
- No devuelve tasas vencidas ni conjuntos incompletos.
- Guarda las actualizaciones dentro de una transacción.
- Comparte solicitudes de una misma base dentro del proceso.
- Utiliza bloqueos de PostgreSQL para coordinar procesos distintos.
- La llamada al proveedor ocurre dentro de la transacción de actualización.
- Mantiene un bloqueo compartido sobre las monedas activas consultadas.
- Limita la espera de bloqueos a seis segundos y la transacción a quince segundos.
- No modifica usuarios, billeteras, balances ni movimientos.

### Pruebas automatizadas

Se incorporaron 99 pruebas:

- Proveedor: 39 pruebas unitarias.
- Servicio y persistencia: 26 pruebas unitarias.
- Ruta HTTP: 34 pruebas.

Estas pruebas simulan el proveedor y PostgreSQL.
Las pruebas HTTP usan el JWT y la validación de sesión existentes.

La suite de esta rama pasó con 806 pruebas en 19 archivos,
partiendo de develop en el commit 12c0ddf.
También pasaron la revisión de tipos, la compilación y la validación de OpenAPI.

### Comprobaciones con servicios reales

Se aprobaron 40 comprobaciones funcionales adicionales en PostgreSQL 16.14,
utilizando una base local temporal y aislada.

Se verificaron:

- Consulta real de Frankfurter desde el cliente Node.
- Persistencia y reutilización de tasas sin repetir la consulta externa.
- Respuesta HTTP autenticada con PostgreSQL real.
- Conservación exacta de los valores extremos de Decimal(24,12).
- Exclusión de monedas inactivas.
- Rollback completo ante un fallo deliberado de escritura.
- Coordinación de solicitudes dentro de un proceso y entre dos procesos independientes.
- Límite de espera por bloqueo y recuperación posterior.
- Rechazo de cuentas inactivas y sesiones revocadas.

Los escenarios de fallos, precisión extrema y concurrencia utilizaron
respuestas controladas del proveedor con PostgreSQL real.

La limpieza final confirmó que las 15 tablas conservaron exactamente
su estado inicial y que la función auxiliar de fallo fue eliminada.
La instancia temporal se apagó después de finalizar las comprobaciones.

Estas 40 comprobaciones son adicionales a la suite de Vitest.

### Reproducción de las comprobaciones funcionales

El script está en
[scripts/verify-exchange-rates-postgres.mjs](scripts/verify-exchange-rates-postgres.mjs).

Su ejecución es manual y requiere:

- Node.js 24 y las dependencias del proyecto instaladas.
- Ejecutarlo desde studelyx-backend, en la rama feature/exchange-rates.
- Una base local aislada llamada studelyx_rates_test en 127.0.0.1:55433.
- El rol studelyx_rates_test_user sin privilegios de administrador.
- DATABASE_URL y DIRECT_URL apuntando a esa misma base, sin parámetros adicionales.
- NODE_ENV=test e INITIAL_USD_BALANCE=100.00.
- Las cinco migraciones aplicadas y las cuatro monedas activas cargadas.
- Ausencia inicial de usuarios, sesiones, contadores de autenticación y tasas.
- Conectividad con Frankfurter y PostgreSQL configurado en UTC.

El script crea una cuenta, una sesión y datos auxiliares de prueba.
También crea temporalmente una función y un trigger para comprobar el rollback.
Al finalizar, elimina sus datos de prueba y verifica el estado inicial.

No forma parte de npm test ni debe ejecutarse contra bases compartidas.
No se deben publicar archivos de configuración con credenciales.

### Alcance pendiente

Quedan pendientes la revisión e integración mediante PR,
la integración con frontend y la validación sobre la infraestructura de despliegue.

S1-09 incorpora el cálculo informativo de importes convertidos en una rama dependiente de este módulo.
Las operaciones que modifican balances corresponden al Sprint 2.

El contrato está en [exchange-rates.yaml](docs/api/exchange-rates.yaml),
referenciado desde el OpenAPI principal.

## Conversiones informativas: S1-09

`POST /api/conversions` requiere JSON con `sourceCurrencyCode`, `targetCurrencyCode`
y `amount` como texto decimal positivo. Las monedas deben estar activas y ser distintas.
No admite parámetros de consulta ni campos adicionales.

- Reutiliza la autenticación y el servicio de tasas S1-08.
- Admite hasta doce dígitos enteros y ocho decimales en el importe.
- Calcula con precisión decimal local de 50 dígitos, sin alterar la configuración global.
- Redondea una sola vez a ocho decimales con HALF_UP.
- Devuelve importes y tasa como texto, con fuente y fechas.
- Rechaza resultados que redondeen a cero o excedan Decimal(20,8), mediante HTTP 422.
- Mantiene Cache-Control: no-store en respuestas y errores.
- Puede actualizar exclusivamente la caché de tasas; no consulta balances ni exige saldo.
- No registra operaciones ni crea una cotización vinculante.
- No requiere nuevas dependencias ni migraciones.

Se incorporaron 67 pruebas: 43 unitarias y 24 HTTP. Estas pruebas simulan
PostgreSQL y el servicio de tasas; el cálculo decimal, JWT y validación de sesión
se ejercitan con sus implementaciones existentes.

Además, se aprobaron 40 comprobaciones funcionales con PostgreSQL local real:
cálculo con Frankfurter, persistencia y renovación de tasas, precisión decimal,
redondeo, validación y controles de acceso.

Los escenarios de precisión y límites utilizaron tasas controladas almacenadas
en PostgreSQL real. La limpieza final confirmó que las 15 tablas conservaron
exactamente su estado inicial y que los balances no fueron modificados.

El script de reproducción está en
[scripts/verify-conversions-postgres.mjs](scripts/verify-conversions-postgres.mjs).
Requiere la base aislada de las comprobaciones de tasas, sin usuarios ni tasas
previas, y ejecutarse desde feature/conversions. Crea y limpia datos sintéticos;
no debe ejecutarse contra bases compartidas.

Esta rama depende de `feature/exchange-rates` (commit de referencia `e680c2c`).
El PR de conversiones debe revisarse después del PR de tasas y retargetearse a
`develop` cuando esa dependencia esté integrada. No se autoriza un merge a `main`.

Contrato: [conversions.yaml](docs/api/conversions.yaml).
