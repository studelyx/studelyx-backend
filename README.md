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
| POST   | `/api/chat/messages`            | Envía un mensaje al asistente educativo, si está habilitado.    |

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

## Studelyx AI: S1-06 y contrato de integración S1-07

`POST /api/chat/messages` requiere JSON con `message` y, opcionalmente, `history`.
Reutiliza Bearer JWT, sesión vigente, cuenta activa y correo verificado.

### Alcance y límites

- Asistente educativo en español sobre monedas y uso general de Studelyx.
- El prompt no le atribuye tasas actuales, saldos ni acceso a operaciones.
- No dispone de herramientas, acceso a billeteras ni consultas de datos personales.
- El frontend envía el historial de esta conversación; el servidor no guarda mensajes.
- Normaliza texto a NFC y recorta espacios exteriores.
- Admite mil caracteres Unicode por mensaje y hasta tres pares user/assistant.
- Rechaza campos extra, roles system y parámetros de consulta.
- Aplica además el límite global de cuerpo JSON de 10 KiB.
- Devuelve reply como texto, junto con provider y model.
- Mantiene Cache-Control: no-store y no modifica cookies.

### Proveedor y configuración

Se propone Gemini API, inicialmente con `gemini-3.5-flash-lite` como modelo configurable.
No requiere nuevas dependencias. Usa una dirección fija, la clave en cabecera,
ninguna herramienta, ningún reintento automático y una espera máxima de diez segundos.
Solicita un candidato y hasta 1024 tokens de salida; limita el cuerpo de respuesta a 64 KiB.
Descarta segmentos marcados como internos y rechaza respuestas vacías o incompletas.

Variables locales:

| Variable        | Uso                                                                                    |
| --------------- | -------------------------------------------------------------------------------------- |
| AI_CHAT_ENABLED | Solo el valor true habilita el chat; permanece desactivado por defecto.                |
| GEMINI_API_KEY  | Clave privada de Gemini, exclusivamente en el servidor.                                |
| GEMINI_MODEL    | Modelo disponible en la cuenta del equipo; la plantilla propone gemini-3.5-flash-lite. |

El chat devuelve CHAT_UNAVAILABLE si está desactivado o la configuración es inválida.
No se deben compartir archivos .env ni claves. Este cambio solo actualiza la plantilla.
La selección del modelo no acredita que la cuenta tenga acceso o cuota disponible.

El mensaje y el historial proporcionados se envían a Google si el chat está habilitado.
No se añaden automáticamente datos de cuenta, balances, contraseñas ni tokens.
No deben utilizarse datos privados en pruebas. El frontend debe informar del uso de
un proveedor externo y del alcance educativo antes de activar la conversación.
Según el nivel contratado, Google puede utilizar el contenido para mejorar sus productos;
confirmar las condiciones vigentes antes de habilitarlo para usuarios.

Referencias oficiales:

- [Modelos](https://ai.google.dev/gemini-api/docs/models).
- [Generación de contenido](https://ai.google.dev/api/generate-content).
- [Condiciones de niveles y precios](https://ai.google.dev/gemini-api/docs/pricing).

### Control persistente de uso

Se añade únicamente la política chatUser: diez mensajes por minuto y usuario,
reutilizando AuthRateLimit y su clave HMAC. No se cambian los límites de autenticación
existentes ni se necesitan migraciones. No se almacena el identificador en claro.
El intento consumido no se devuelve si el proveedor falla. El exceso responde 429
con Retry-After; si PostgreSQL no puede aplicar el límite, no se llama al modelo.
Este límite no sustituye un presupuesto o una cuota global configurada en el proveedor.

### Integración con frontend

- Usar el cliente HTTP existente y el access token de la sesión.
- Enviar solo message e history, sin userId, claves, modelo ni instrucciones del sistema.
- Mantener el historial separado por sesión y limpiarlo al cerrar sesión.
- Mostrar reply como texto escapado; no insertar HTML del modelo.
- Gestionar 401/403 con el flujo de sesión existente.
- Respetar Retry-After ante 429 y no reintentar automáticamente llamadas al modelo.
- Mostrar 422 como una respuesta no generada y 503 como indisponibilidad temporal.
- No presentar texto del modelo como una tasa verificada o una operación ejecutada.

### Validación y pendientes

Se incorporaron 96 pruebas automatizadas en cinco archivos: contrato/configuración,
proveedor, servicio, política de uso y HTTP. Usan proveedor y PostgreSQL simulados.
Además, se aprobaron 31 comprobaciones funcionales con PostgreSQL 16.14 local
y una respuesta controlada de Gemini.

Se verificaron autenticación, cuota persistente, reinicio de ventana,
coordinación entre dos procesos, controles de acceso y manejo de errores.
La limpieza final confirmó que las 15 tablas conservaron su estado inicial.

Script: [verify-chat-postgres.mjs](scripts/verify-chat-postgres.mjs).
Requiere la base aislada de pruebas, inicialmente sin usuarios, sesiones,
contadores ni tasas, y ejecutarse desde feature/studelyx-ai.

No se utilizó una clave real ni se transmitieron mensajes a Gemini.
La generación real con Gemini, la evaluación de calidad y el recorrido
en navegador siguen pendientes.

Las instrucciones del modelo no garantizan exactitud ni resistencia absoluta
a instrucciones maliciosas; la ausencia de herramientas limita su capacidad de actuar.

Esta rama parte de develop en 12c0ddf y es independiente de Wallet, tasas y conversiones.
El contrato está en [chat.yaml](docs/api/chat.yaml).
