# Studelyx Backend

API REST de Studelyx Wallet, una billetera educativa multidivisa con saldos y operaciones
simulados. Permite registrar usuarios, verificar el correo, gestionar sesiones, recuperar
el acceso y consultar la billetera propia y el catálogo de monedas.

El [contrato OpenAPI](docs/api/openapi.yaml) describe la API. La URL base local predeterminada
es `http://localhost:3000/api`.

## Entorno validado

- Node.js 24.19.0 y npm 11.17.0. La integración continua comprueba ambas versiones.
- TypeScript 7.1.2, Express 5.3.0 y Zod 4.6.7.
- PostgreSQL, Prisma CLI, Prisma Client y adaptador PostgreSQL 7.10.1, pg 8.23.1.
- Argon2 0.45.3, jsonwebtoken 9.0.3 y `@aws-sdk/client-ses` 3.1197.0.
- tsx 4.23.16, Vitest 5.1.2, Supertest 7.3.2, Prettier 3.10.3 y Redocly CLI 2.99.0.

Necesitas Git y Bash. En Windows puedes usar Git Bash. Para levantar la API o ejecutar
la prueba funcional necesitas PostgreSQL. La suite automatizada usa consultas simuladas.
El envío real de correo requiere acceso autorizado a Amazon SES y un remitente verificado.

## Clonación e instalación

Para trabajar con los cambios integrados usa `develop`. Para revisar un PR antes del merge,
asigna a `rama` la rama publicada del PR, por ejemplo `feature/wallet-currencies`.
Confirma que el commit coincide con la revisión que quieres probar. Los cambios locales
sin publicar quedan fuera de cualquier clon.

```bash
rama=develop
git clone --branch "$rama" https://github.com/studelyx/studelyx-backend.git &&
  cd studelyx-backend &&
  git log -1 --oneline &&
  npm ci
```

Ejecuta los siguientes comandos desde la raíz del repositorio. `npm ci` utiliza
`package-lock.json` para reproducir las versiones de la revisión seleccionada.

Elige una sola modalidad de instalación. Para una revisión estricta, sustituye el `npm ci`
habitual por `npm ci --no-audit --strict-allow-scripts`. La opción `--no-audit` permite
auditar por separado y `--strict-allow-scripts` detiene la instalación si quedan scripts
de instalación de dependencias pendientes de revisión.

La propiedad `allowScripts` de [package.json](package.json) define los permisos para esos
scripts. Cuando cambien las dependencias, evalúa cada cambio de permisos por separado.

## Variables de entorno

Crea `.env` a partir de la [plantilla](.env.example) si aún no existe.

```bash
if [ ! -e .env ]; then
  cp .env.example .env
fi
```

Configura valores propios para cada entorno. Mantén las credenciales, los tokens y los
enlaces de acceso fuera de Git, capturas y conversaciones.

- `NODE_ENV` admite `development`, `test` y `production`. El valor predeterminado es `development`.
- `PORT` define el puerto HTTP. De forma predeterminada es `3000`.
- `FRONTEND_URL` identifica el origen autorizado, sin ruta, parámetros ni fragmento.
  En desarrollo y pruebas se usa `http://localhost:5173` por defecto. En producción
  se exige un origen HTTPS explícito. En local usa el mismo nombre de host para ambos servicios.
- `DATABASE_URL` conecta la aplicación y el seed con PostgreSQL.
- `DIRECT_URL` conecta Prisma Migrate con PostgreSQL.
- `JWT_ACCESS_SECRET` requiere al menos 32 bytes UTF-8.
- `AUTH_RATE_LIMIT_SECRET` requiere 64 caracteres hexadecimales en minúsculas.
  Genera los dos secretos de forma aleatoria e independiente.
- `INITIAL_USD_BALANCE` define el saldo ficticio inicial. Admite un valor no negativo
  de hasta 12 dígitos enteros y 2 decimales. La plantilla propone `100.00`.
  El registro falla si falta el valor o es inválido.
- `AWS_REGION` y `SES_FROM_EMAIL` configuran el envío de correo.
  Usa `AWS_ACCESS_KEY_ID` y `AWS_SECRET_ACCESS_KEY` solo si el entorno suministra
  credenciales de AWS mediante estas variables.

## PostgreSQL, Prisma y monedas

La [configuración de Prisma](prisma7.config.ts) enlaza el [esquema](prisma/schema.prisma),
las [migraciones](prisma/migrations/) y el [seed](prisma/seed.ts).

Valida el esquema y genera el cliente antes de comprobar tipos, compilar, iniciar la API
o ejecutar las pruebas. Repite la generación cuando cambie el esquema.

```bash
npx --no-install prisma validate --config prisma7.config.ts &&
  npx --no-install prisma generate --config prisma7.config.ts
```

**Preparación de una base local aislada.** Los siguientes comandos escriben en PostgreSQL.
Comprueba primero que `DIRECT_URL` y `DATABASE_URL` apuntan a la misma base local en UTC.
Revisa también las variables exportadas en la terminal. Evita ejecutar este bloque
contra Supabase o bases compartidas.

```bash
npx --no-install prisma migrate deploy --config prisma7.config.ts &&
  npx --no-install prisma migrate status --config prisma7.config.ts &&
  npx --no-install prisma db seed --config prisma7.config.ts
```

El seed crea o actualiza USD, ARS, COP y PEN. Conserva el estado de actividad de las
monedas existentes. Si una estaba inactiva, repetir el seed la deja inactiva.

El [registro](src/modules/auth/auth.register.ts) y el catálogo consultan la
[lista de monedas soportadas](src/config/supported-currencies.ts). El registro requiere
las cuatro monedas activas y crea en una transacción el usuario, la billetera y sus
cuatro balances. USD recibe el saldo configurado y los demás comienzan en cero.
Al ampliar el catálogo, revisa también el seed y `CurrencyCode` en OpenAPI.

En entornos compartidos, coordina las migraciones con el equipo, utiliza conexiones TLS
con certificado validado, sesiones UTC y roles con privilegios mínimos. Mantén deshabilitada
la Data API de Supabase según la configuración del proyecto.

## Desarrollo

Inicia la API con `npm run dev`. En otra terminal comprueba que responde.

```bash
curl --fail --show-error http://localhost:3000/api/health
```

El endpoint de salud responde con `status` igual a `ok` y `service` igual a `studelyx-backend`.

| Comando                    | Función                                                       |
| -------------------------- | ------------------------------------------------------------- |
| `npm run dev`              | Inicia el servidor con recarga automática.                    |
| `npm run build`            | Compila TypeScript en `dist/`.                                |
| `npm start`                | Ejecuta el servidor compilado.                                |
| `npm run typecheck`        | Comprueba los tipos de la aplicación.                         |
| `npm run typecheck:seed`   | Comprueba los tipos del seed.                                 |
| `npm run typecheck:all`    | Comprueba los archivos TypeScript del proyecto y sus pruebas. |
| `npm test`                 | Ejecuta Vitest una vez.                                       |
| `npm run test:watch`       | Ejecuta Vitest en modo interactivo.                           |
| `npm run format:check`     | Comprueba el formato de los archivos incluidos.               |
| `npm run format`           | Modifica los archivos incluidos para aplicar Prettier.        |
| `npm run validate:openapi` | Valida el contrato con Redocly CLI.                           |

## Endpoints

| Método | Ruta                            | Función                                                         |
| ------ | ------------------------------- | --------------------------------------------------------------- |
| GET    | `/api/health`                   | Comprueba que la API responde.                                  |
| POST   | `/api/auth/register`            | Crea la cuenta y la billetera e intenta enviar la verificación. |
| POST   | `/api/auth/verify-email`        | Verifica el correo con el token del enlace.                     |
| POST   | `/api/auth/resend-verification` | Solicita otro enlace de verificación.                           |
| POST   | `/api/auth/login`               | Inicia una sesión.                                              |
| GET    | `/api/auth/me`                  | Consulta los datos del usuario autenticado.                     |
| POST   | `/api/auth/refresh`             | Rota el refresh token y renueva el acceso.                      |
| POST   | `/api/auth/logout`              | Revoca la sesión identificada.                                  |
| POST   | `/api/auth/forgot-password`     | Solicita un enlace de recuperación.                             |
| POST   | `/api/auth/reset-password`      | Cambia la contraseña y revoca las sesiones anteriores.          |
| GET    | `/api/wallet`                   | Devuelve la billetera propia y sus balances.                    |
| GET    | `/api/currencies`               | Lista las monedas soportadas y activas.                         |
| GET    | `/api/exchange-rates?base=USD`  | Consulta tasas de referencia entre monedas activas.             |

El [contrato principal](docs/api/openapi.yaml) referencia el
[contrato de Wallet & Currencies](docs/api/wallet-currencies.yaml). Conserva ambos archivos
en el mismo directorio al integrar el frontend. Usa el estado HTTP y `error.code` para
gestionar errores. Ante `429 RATE_LIMIT_EXCEEDED`, respeta la cabecera `Retry-After`.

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

Para una cuenta antigua con contraseña bcrypt, verifica primero el correo si está pendiente.
Usa el flujo de recuperación para establecer una contraseña nueva protegida con Argon2id.

## Wallet & Currencies

Ambas consultas requieren un token Bearer, sesión vigente, cuenta activa y correo verificado.
Las respuestas incluyen `Cache-Control: no-store`. La cookie de renovación por sí sola
no autoriza estas consultas.

### Billetera propia

`GET /api/wallet` identifica al usuario por la sesión. Los parámetros `userId` y `walletId`
no permiten consultar otra billetera. Cuando falta la billetera, la API devuelve
`404 WALLET_NOT_FOUND` y no crea registros durante la consulta.

`data.balances` contiene los balances persistidos, ordenados por `currencyCode`.
Una moneda inactiva o fuera del catálogo puede conservar un saldo visible.
`amount` es texto decimal exacto con ocho decimales, por ejemplo `"100.00000000"`.
Conserva el valor original. Usa `decimalPlaces` para la presentación y `active` para
conocer el estado de la moneda en la base.

En S1-04, la respuesta HTTP 200 incluye siempre `data.totalUsd` en `null` y
`data.totalUsdReason` en `"RATES_UNAVAILABLE"`. El frontend debe mostrar los saldos por
moneda e indicar que el total está pendiente. Interpretar `null` como cero ocultaría el
valor de la billetera.

El contrato reserva para S1-08 el caso con tasas disponibles. El total será texto decimal
y el motivo será `null`. Si falta una cotización necesaria, se omitirá la conversión
parcial y el total permanecerá en `null`.

El endpoint de tasas de esta revisión no implementa por sí solo la agregación
de balances en USD. Esa conexión de valoración sigue pendiente; la respuesta
actual de la billetera conserva `totalUsd: null` y `totalUsdReason: "RATES_UNAVAILABLE"`.

### Catálogo de monedas

`GET /api/currencies` devuelve en `data` las monedas soportadas y activas, ordenadas por
`code`. Cada elemento incluye `code`, `name`, `symbol` y `decimalPlaces`. Usa este catálogo
para los selectores. Si ninguna moneda cumple ambas condiciones, la API devuelve HTTP 200
con `data` igual a `[]`. Los parámetros de consulta no amplían el catálogo.

Por ejemplo, si se desactiva USD, el saldo existente sigue visible en la billetera y
USD deja de aparecer en el catálogo. EUR queda fuera del catálogo incluso si está activo.

## Validación e integración continua

### Pruebas automatizadas

El [workflow de GitHub Actions](.github/workflows/ci.yml) se ejecuta en PR hacia `develop`
y `main`. Comprueba las versiones de Node.js y npm, instala y audita las dependencias,
valida Prisma, genera el cliente, revisa formato, OpenAPI y tipos, ejecuta Vitest y compila.
Utiliza conexiones de prueba y consultas simuladas. Las pruebas funcionales con PostgreSQL
y los despliegues se ejecutan por separado.

La integración continua ejecuta `npm ci --no-audit` y después `npm audit` para consultar
vulnerabilidades conocidas en las dependencias auditadas. Las auditorías de npm requieren
acceso al registro correspondiente.

Estas comprobaciones locales complementarias aún no forman parte del workflow de GitHub Actions.

- `npm audit --omit=dev` omite las dependencias de desarrollo en la auditoría.
- `npm audit signatures` verifica las firmas del registro y las declaraciones de procedencia
  disponibles.

Antes de aplicar actualizaciones o correcciones, revisa los hallazgos, evalúa la compatibilidad
y comprueba los resultados de las pruebas de regresión.

### Verificador local de Wallet & Currencies

Consulta la [guía de pruebas de Wallet & Currencies](docs/testing/wallet-currencies.md)
para elegir el nivel de validación según tu objetivo.

- Usa el **nivel A** para comprobar una instalación nueva o revisar cambios sin iniciar
  PostgreSQL. Sigue las secciones 4 a 6. Las pruebas simulan las consultas y el modo
  `--check-only` revisa los archivos y las migraciones sin conectarse a la base.
- Usa el **nivel B** para probar la integración con PostgreSQL real. Completa primero el
  nivel A y sigue las secciones 7 a 15. Usa un clúster local aislado, confirma el destino
  antes de escribir y verifica la limpieza de los datos de prueba antes del cierre.

El [verificador](scripts/verify-wallet-currencies-postgres.mjs) se ejecuta por separado
de `npm test`. Antes de usarlo, confirma que tu revisión incluye los dos modos explícitos.
El siguiente bloque comprueba la sintaxis, el formato del archivo `.mjs` y la coincidencia
de las migraciones con Git, sin conectarse a PostgreSQL.

```bash
(
  set -eu
  archivo=scripts/verify-wallet-currencies-postgres.mjs
  grep -q -- '--check-only' "$archivo"
  grep -q -- '--run-local' "$archivo"
  node --check "$archivo"
  npx --no-install prettier --check "$archivo"
  node "$archivo" --check-only
)
```

**Prueba funcional con escritura temporal.** El modo `--run-local` requiere PostgreSQL
en `127.0.0.1:55432`, base `studelyx_wallet_test`, rol limitado `studelyx_wallet_test_user`
y sesiones UTC. El estado inicial debe contener cinco migraciones aplicadas, cuatro
monedas activas y las otras trece tablas vacías. Cierra otras conexiones a esa base.

Si usas DPAPI en Windows, ejecuta el supervisor local que recupera la clave para el proceso
de prueba. Los scripts PowerShell y las credenciales de cada equipo quedan fuera del repositorio.

Si dispones de la clave del rol (64 caracteres hexadecimales en minúsculas), puedes usar
Bash tras completar la comprobación estática. Introduce la clave cuando se solicite.

```bash
(
  set -eu
  archivo=scripts/verify-wallet-currencies-postgres.mjs
  grep -q -- '--run-local' "$archivo"
  set +x
  export NODE_ENV=test TZ=UTC
  read -r -s -p 'Clave del rol temporal: ' WALLET_TEST_PASSWORD
  printf '\n'
  export WALLET_TEST_PASSWORD
  node --import tsx "$archivo" --run-local
)
```

El verificador prepara dos cuentas y sesiones sintéticas, modifica temporalmente balances
y monedas, consulta ambas rutas mediante Supertest y ejecuta una limpieza selectiva.
Exige `Prueba funcional APROBADA`, `Limpieza CONFIRMADA`, `Resultado global CORRECTO` y
código de salida `0`. Si falla o se interrumpe, revisa el inventario antes de repetir.

### Evidencia de la revisión de Wallet & Currencies

- Vitest aprobó 752 pruebas en 20 archivos. El total incluye 45 pruebas del módulo.
  Wallet aporta 9 unitarias y 18 HTTP. Currencies aporta 4 unitarias y 14 HTTP.
- El verificador completó 72 comprobaciones con PostgreSQL 18.7 en Windows. Se verificaron
  el aislamiento entre usuarios, los importes extremos, las restricciones de acceso y el
  catálogo. Tras la limpieza se comparó el contenido de las 15 tablas con el inventario inicial.
- Se aplicaron cinco migraciones en la base temporal. Dos ejecuciones del seed conservaron
  las cuatro monedas sin duplicados, sus datos funcionales y sus fechas de creación.
- La revisión anterior registró 43 comprobaciones en PostgreSQL 16.14. Es un antecedente
  independiente de la ejecución en PostgreSQL 18.7.
- En el mismo equipo Windows se preparó una copia local independiente con los cambios
  pendientes y sin el archivo `.env` original. Se conservaron intactos los archivos del
  proyecto original. Tras una instalación limpia de dependencias, se generó Prisma Client
  desde cero y se superaron las comprobaciones automatizadas y la compilación. Queda pendiente
  reproducir la instalación desde GitHub una vez publicados los cambios, repetirla en otros
  equipos y completar la validación en otros sistemas operativos.

## Estado y pendientes

La revisión cubre el backend. Queda pendiente validar el flujo completo de autenticación
desde el navegador y la entrega real de correos mediante SES.
El [script de correo](scripts/send-test-email.ts) realiza un envío real a `SES_FROM_EMAIL`.
Úsalo únicamente con autorización.

Está previsto que la integración de tasas de S1-08 habilite la valoración de la billetera.
Las operaciones de cambio y el historial quedan fuera de esta entrega. Google OAuth y las
reglas de completitud del perfil se mantienen fuera del alcance actual.

El equipo integra cambios en `develop` mediante PR. Antes del despliegue, comprueba las
cookies, los orígenes permitidos y la identificación de IP con los dominios y proxies finales.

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

El cálculo de importes convertidos corresponde al siguiente módulo, S1-09.
Las operaciones que modifican balances corresponden al Sprint 2.

El contrato está en [exchange-rates.yaml](docs/api/exchange-rates.yaml),
referenciado desde el OpenAPI principal.

### Actualización con Wallet & Currencies

La unión con `develop` en `cfec6a8` se validó en una copia aislada con 851 pruebas
en 23 archivos. Pasaron también tipos, compilación, formato y OpenAPI.
Se conservaron las rutas de billetera, monedas y tasas, junto con sus contratos.
No se ejecutaron migraciones ni comprobaciones con bases compartidas durante esta unión.
