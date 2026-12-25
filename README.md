# Studelyx Backend

API REST de Studelyx Wallet, una billetera digital educativa
multidivisa que opera con saldos y transacciones simulados.

## Tecnologías

- Node.js
- TypeScript
- Express
- Prisma ORM
- PostgreSQL
- Supabase
- Zod
- Vitest
- Supertest
- AWS SES

## Arquitectura

El frontend consume la API REST del backend. El acceso a PostgreSQL
se realiza exclusivamente a través del backend mediante Prisma.

```text
Frontend → API REST (Express) → Prisma ORM → PostgreSQL (Supabase)
```

Las validaciones, la autenticación, la autorización y las reglas
de negocio se gestionan en el backend.

El frontend no debe conectarse directamente a las tablas de Supabase
ni almacenar credenciales de PostgreSQL.

## Configuración local

### Instalación

Clonar el repositorio e instalar las dependencias utilizando
el archivo de bloqueo versionado.

```bash
npm ci
```

Crear un archivo `.env` a partir de `.env.example`.

```bash
cp .env.example .env
```

Completar las variables utilizando las credenciales autorizadas
para el entorno correspondiente.

No sobrescribir un archivo `.env` existente que ya esté configurado.

### Variables de entorno

| Variable                 | Propósito                                       |
| ------------------------ | ----------------------------------------------- |
| `NODE_ENV`               | Entorno de ejecución.                           |
| `PORT`                   | Puerto del servidor HTTP.                       |
| `FRONTEND_URL`           | Origen autorizado para el frontend.             |
| `DATABASE_URL`           | Conexión PostgreSQL utilizada por el backend.   |
| `DIRECT_URL`             | Conexión utilizada por Prisma para migraciones. |
| `JWT_ACCESS_SECRET`      | Secreto de firma de access tokens.              |
| `AUTH_RATE_LIMIT_SECRET` | Secreto HMAC para las claves de rate limiting.  |
| `INITIAL_USD_BALANCE`    | Saldo ficticio inicial en USD.                  |
| `AWS_REGION`             | Región de AWS utilizada por SES.                |
| `SES_FROM_EMAIL`         | Remitente autorizado para el envío de correos.  |
| `AWS_ACCESS_KEY_ID`      | Credencial AWS autorizada, cuando corresponda.  |
| `AWS_SECRET_ACCESS_KEY`  | Credencial AWS autorizada, cuando corresponda.  |

Consideraciones:

- `JWT_ACCESS_SECRET` debe contener al menos 32 bytes UTF-8.
- `AUTH_RATE_LIMIT_SECRET` debe contener exactamente 64 caracteres
  hexadecimales en minúsculas.
- Los secretos JWT y HMAC deben ser independientes.
- El secreto de rate limiting debe mantenerse estable entre las
  instancias que comparten los contadores.
- `INITIAL_USD_BALANCE` debe contener un importe no negativo
  con hasta dos decimales. No tiene un valor predeterminado.
- `FRONTEND_URL` debe coincidir con el origen autorizado.
- Las credenciales y secretos reales no deben incluirse en Git.

## Entornos de base de datos

| Entorno          | Propósito                                                |
| ---------------- | -------------------------------------------------------- |
| `studelyx-dev`   | Desarrollo e integración compartidos por el equipo.      |
| `studelyx-test`  | Validación de funcionalidades y migraciones autorizadas. |
| PostgreSQL local | Pruebas aisladas de desarrollo.                          |

Antes de ejecutar cualquier operación sobre PostgreSQL, comprobar
que las conexiones apuntan al entorno correspondiente.

Las pruebas que crean, actualizan o eliminan registros deben
realizarse exclusivamente en un entorno de pruebas autorizado.

### Conexiones seguras

Para las conexiones Supabase se utilizan:

- Transaction pooler, puerto `6543`, para `DATABASE_URL`.
- Direct connection o Session pooler, puerto `5432`,
  para `DIRECT_URL`.

Se recomienda utilizar TLS con validación estricta:

```text
sslmode=verify-full
sslrootcert=RUTA_ABSOLUTA_DEL_CERTIFICADO
```

El certificado raíz debe obtenerse desde el panel oficial de
Supabase. La ruta debe corresponder al entorno local de cada
integrante y estar correctamente codificada en la URL.

Ejemplo de parámetros:

```text
?sslmode=verify-full&sslrootcert=RUTA_ABSOLUTA_CODIFICADA
```

Si la cadena ya contiene parámetros, añadir los nuevos utilizando
`&` y evitar configuraciones duplicadas.

No deshabilitar la validación de certificados para resolver
problemas de conexión.

Las sesiones de PostgreSQL deben utilizar la zona horaria UTC
para mantener una interpretación consistente de los instantes
de expiración.

### Seguridad de Supabase

La Data API de `studelyx-dev` y `studelyx-test` se mantiene
deshabilitada porque la aplicación utiliza Express y Prisma.

Durante la revisión de Auth & Users se identificaron privilegios
innecesarios de los roles `anon` y `authenticated` sobre las tablas
del esquema `public`, incluidos:

- `TRUNCATE`
- `REFERENCES`
- `TRIGGER`
- `MAINTAIN`

Se revocaron los privilegios de ambos roles sobre las tablas
identificadas y sus concesiones predeterminadas para futuras
tablas creadas por el rol de migraciones verificado.

La intervención se realizó mediante transacciones SQL controladas,
con comprobaciones previas de estructura y propiedad y validaciones
posteriores de permisos efectivos.

Se utilizó `RESTRICT` para evitar revocaciones en cascada.

Resultados de la revisión del 25 de diciembre de 2026:

| Entorno         | Tablas verificadas | Tablas con permisos innecesarios |
| --------------- | -----------------: | -------------------------------: |
| `studelyx-dev`  |                 11 |                                0 |
| `studelyx-test` |                 15 |                                0 |

También se verificó la ausencia de privilegios predeterminados
innecesarios para los roles consultados y que Prisma conserva
el acceso autorizado.

La corrección:

- No modificó registros existentes.
- No aplicó migraciones.
- No añadió políticas RLS.
- No cambió la propiedad de las tablas.
- No requirió dependencias ni cambios en el código del backend.

Estas decisiones corresponden a la arquitectura actual.
Cualquier futura habilitación de la Data API requiere una revisión
previa de los permisos, las políticas RLS y las vías de acceso.

## Prisma y migraciones

Generar el cliente Prisma desde el esquema versionado.

```bash
npx --no-install prisma generate --config prisma7.config.ts
```

Validar el esquema y consultar el estado de las migraciones
únicamente con conexiones del entorno autorizado.

```bash
npx --no-install prisma validate --config prisma7.config.ts
npx --no-install prisma migrate status --config prisma7.config.ts
```

Las migraciones se encuentran en `prisma/migrations/`.

La migración `20261224200000_add_auth_rate_limit` incorpora
la persistencia de los contadores de autenticación.

Al cierre de la revisión de seguridad, `studelyx-dev` todavía
no dispone de todas las tablas necesarias para la implementación
actual de Auth & Users.

Por ello, la revocación de permisos no debe interpretarse
como una actualización del esquema de desarrollo.

No ejecutar `migrate deploy`, `migrate dev`, `db push`,
`migrate reset` ni `db seed` contra la base compartida sin
verificar el destino y coordinar previamente la operación
con el equipo.

El seed configura las monedas USD, PEN, ARS y COP.
La asignación del saldo inicial corresponde al registro
del usuario, no al seed.

## Ejecución del servidor

```bash
npm run dev
```

El backend utiliza por defecto el puerto `3000`.

Endpoint de comprobación:

```text
GET http://localhost:3000/api/health
```

La respuesta de health confirma que la API responde, pero no
constituye por sí sola una comprobación de PostgreSQL.

## Documentación de la API

El contrato de integración se encuentra en:

[`docs/api/openapi.yaml`](docs/api/openapi.yaml)

El documento OpenAPI es la referencia para las rutas,
los esquemas, las respuestas y los códigos de error.

### Endpoints implementados en Auth & Users

| Método | Endpoint                 | Funcionalidad                     |
| ------ | ------------------------ | --------------------------------- |
| GET    | `/api/health`            | Estado del servicio.              |
| POST   | `/api/auth/register`     | Registro de usuario.              |
| POST   | `/api/auth/login`        | Inicio de sesión.                 |
| POST   | `/api/auth/verify-email` | Verificación de correo.           |
| POST   | `/api/auth/logout`       | Cierre de sesión.                 |
| GET    | `/api/auth/me`           | Consulta del usuario autenticado. |

La disponibilidad de estos endpoints en un entorno concreto
depende de que su configuración y migraciones estén al día.

### Autenticación

La implementación actual incluye:

- Registro atómico de usuario, billetera y cuatro balances.
- Protección de contraseñas mediante bcrypt.
- Validación de datos mediante Zod.
- Verificación del correo electrónico mediante tokens de un uso.
- Access tokens JWT con vigencia de 15 minutos.
- Sesiones con una vigencia máxima de 7 días.
- Refresh tokens asociados a sesiones.
- Almacenamiento del hash de los refresh tokens.
- Cookie `HttpOnly` para el refresh token.
- Revocación de sesiones.
- Protección mediante middleware de autenticación.

La renovación y rotación de refresh tokens todavía están pendientes.

El frontend debe utilizar el contrato OpenAPI vigente y no
simular funcionalidades de autenticación que aún no existan.

### Rate limiting

Los contadores de autenticación se almacenan en PostgreSQL.

La ventana actual es de 900 segundos.

| Política                      | Límite por ventana |
| ----------------------------- | -----------------: |
| Login por IP                  |                100 |
| Login por correo e IP         |                 10 |
| Login por correo normalizado  |                 40 |
| Registro por IP               |                 20 |
| Verificación de correo por IP |                 30 |

Las claves de los contadores utilizan HMAC-SHA-256.

Las operaciones que superan el límite reciben HTTP `429`
con el encabezado `Retry-After`.

Si el mecanismo de rate limiting no se encuentra disponible,
la operación protegida se rechaza mediante HTTP `503`.

## Pruebas y calidad

```bash
npm test
npm run typecheck:all
npm run build
npm run format:check
git diff --check
```

Últimos resultados verificados durante el fortalecimiento
inicial de Auth & Users:

- 145 pruebas automatizadas aprobadas en 11 archivos.
- Typecheck, build y formato correctos.
- Cinco migraciones aplicadas correctamente en PostgreSQL local.
- Validación real de persistencia, expiración y concurrencia
  del rate limiter.
- 67 solicitudes HTTP ejecutadas contra un servidor temporal
  con PostgreSQL local.
- Limpieza selectiva de los contadores utilizados en pruebas.
- Comprobaciones de acceso mediante Prisma y TLS en
  `studelyx-dev` y `studelyx-test`.

Estas comprobaciones no representan todavía una certificación
del módulo completo de Auth & Users ni un despliegue final.

## Estado y continuidad del proyecto

La rama de trabajo es `feature/auth-users`.
La rama de integración del equipo es `develop`.

### Auth & Users

- [x] Fortalecimiento de validaciones y rate limiting.
- [x] Corrección y verificación de permisos de Supabase.
- [ ] Renovación y rotación de refresh tokens.
- [ ] Reenvío de verificación de correo.
- [ ] Recuperación y restablecimiento de contraseña.
- [ ] Google OAuth.
- [ ] Reglas de completitud del perfil.
- [ ] Validación funcional completa del módulo.
- [ ] Actualización final del contrato OpenAPI.
- [ ] Revisión del equipo, CI e integración mediante PR.

### Etapas posteriores

- Integración funcional de Auth en el frontend.
- Servicios de billetera, monedas y dashboard.
- Studelyx AI.
- Tasas de cambio y conversión.
- Compra, venta e intercambio.
- Historial de transacciones.
- Edición integral del perfil y preferencias.
- Notificaciones de operaciones.
- Revisión de seguridad, accesibilidad y publicación final.

Antes del despliegue se deberá verificar la configuración de
proxies confiables, la gestión de contadores expirados y la
compatibilidad de las cookies con los dominios definitivos.

Toda funcionalidad se considerará completada únicamente
cuando disponga de implementación, documentación,
pruebas y revisión correspondientes.
