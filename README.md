# Studelyx Backend

API REST de Studelyx Wallet, una billetera digital educativa multidivisa
que opera con saldos y transacciones simulados.

## Tecnologías

- Node.js y TypeScript
- Express
- Prisma ORM
- PostgreSQL y Supabase
- Zod
- JWT y bcrypt
- AWS SES
- Vitest y Supertest

## Arquitectura

```text
Frontend → API REST (Express) → Prisma ORM → PostgreSQL
```

El backend centraliza las validaciones, la autenticación,
la autorización y las reglas de negocio.

El frontend consume exclusivamente la API REST y no debe acceder
directamente a PostgreSQL ni almacenar credenciales de base de datos.

## Configuración local

Instalar las dependencias desde la raíz del repositorio:

```bash
npm ci
```

Crear el archivo `.env` únicamente si todavía no existe:

```bash
if [ ! -e .env ]; then
  cp .env.example .env
else
  echo "El archivo .env ya existe. Se conserva su configuración."
fi
```

Completar las variables con las credenciales autorizadas
para el entorno correspondiente.

### Variables de entorno

| Variable                 | Descripción                            |
| ------------------------ | -------------------------------------- |
| `NODE_ENV`               | Entorno de ejecución.                  |
| `PORT`                   | Puerto HTTP del backend.               |
| `FRONTEND_URL`           | Origen autorizado del frontend.        |
| `DATABASE_URL`           | Conexión PostgreSQL de la aplicación.  |
| `DIRECT_URL`             | Conexión PostgreSQL para migraciones.  |
| `JWT_ACCESS_SECRET`      | Secreto de firma de los access tokens. |
| `AUTH_RATE_LIMIT_SECRET` | Secreto HMAC del rate limiting.        |
| `INITIAL_USD_BALANCE`    | Saldo ficticio inicial en USD.         |
| `AWS_REGION`             | Región de AWS SES.                     |
| `SES_FROM_EMAIL`         | Remitente autorizado para correos.     |
| `AWS_ACCESS_KEY_ID`      | Credencial AWS, cuando corresponda.    |
| `AWS_SECRET_ACCESS_KEY`  | Credencial AWS, cuando corresponda.    |

Requisitos:

- `JWT_ACCESS_SECRET`: mínimo 32 bytes UTF-8.
- `AUTH_RATE_LIMIT_SECRET`: 64 caracteres hexadecimales en minúsculas.
- Ambos secretos deben ser independientes.
- `INITIAL_USD_BALANCE`: importe no negativo, con hasta 12 dígitos
  enteros y dos decimales. No tiene valor predeterminado.
- No incluir credenciales ni secretos reales en Git.

## Base de datos

| Entorno          | Propósito                       |
| ---------------- | ------------------------------- |
| `studelyx-dev`   | Desarrollo compartido.          |
| `studelyx-test`  | Validación de funcionalidades.  |
| PostgreSQL local | Pruebas aisladas de desarrollo. |

Para las conexiones Supabase se utiliza el Transaction Pooler
en el puerto `6543` para la aplicación y una conexión directa
o Session Pooler en el puerto `5432` para migraciones.

Las conexiones remotas deben utilizar TLS con validación del
certificado y las sesiones de PostgreSQL deben operar en UTC.

La Data API permanece deshabilitada en los entornos compartidos.
Los roles `anon` y `authenticated` no deben tener privilegios
innecesarios sobre las tablas de la aplicación.

Verificar siempre el entorno antes de ejecutar migraciones,
seeds u operaciones que modifiquen registros.

### Prisma

Generar el cliente:

```bash
npx --no-install prisma generate --config prisma7.config.ts
```

Validar el esquema y consultar el estado de las migraciones:

```bash
npx --no-install prisma validate --config prisma7.config.ts
npx --no-install prisma migrate status --config prisma7.config.ts
```

Las migraciones versionadas se encuentran en `prisma/migrations/`.

No aplicar migraciones ni seeds en bases compartidas sin
coordinación previa con el equipo.

El seed configura las monedas USD, PEN, ARS y COP.
El saldo inicial se asigna durante el registro del usuario.

## Ejecución

Modo desarrollo:

```bash
npm run dev
```

El servidor utiliza por defecto:

```text
http://localhost:3000
```

Compilar y ejecutar:

```bash
npm run build
npm start
```

## API REST

La documentación técnica se encuentra en
[`docs/api/openapi.yaml`](docs/api/openapi.yaml).

### Auth & Users

| Método | Endpoint                 | Funcionalidad                     |
| ------ | ------------------------ | --------------------------------- |
| GET    | `/api/health`            | Estado del servicio.              |
| POST   | `/api/auth/register`     | Registro de usuario.              |
| POST   | `/api/auth/login`        | Inicio de sesión.                 |
| POST   | `/api/auth/verify-email` | Verificación de correo.           |
| POST   | `/api/auth/refresh`      | Renovación de sesión.             |
| POST   | `/api/auth/logout`       | Cierre de sesión.                 |
| GET    | `/api/auth/me`           | Consulta del usuario autenticado. |

### Autenticación y seguridad

- Contraseñas protegidas mediante bcrypt.
- Access tokens JWT con vigencia de 15 minutos.
- Sesiones persistentes con vigencia máxima de siete días.
- Refresh tokens almacenados mediante hash y rotados en cada renovación.
- Cookie `HttpOnly`, `SameSite=Lax` y `Secure` en producción.
- Revocación de sesiones ante reutilización de refresh tokens.
- Cierre de sesión mediante cookie o access token válido.
- Rate limiting persistente en PostgreSQL.
- Validación del origen autorizado en operaciones mediante cookies.

Para consumir la API desde el frontend, utilizar
`credentials: 'include'` en login, refresh y logout,
y evitar renovaciones simultáneas de la misma sesión.

Las rutas protegidas utilizan:

```http
Authorization: Bearer <access_token>
```

La configuración de cookies y proxies debe verificarse
con los dominios e infraestructura definitivos antes del despliegue.

## Pruebas y calidad

```bash
npm test
npm run typecheck:all
npm run build
npm run format:check
git diff --check
```

Las pruebas deben ejecutarse sin utilizar datos reales ni modificar
los entornos compartidos.

## Estado del desarrollo

El módulo Auth & Users se encuentra en desarrollo.

Pendientes:

- Reenvío de verificación de correo.
- Recuperación y restablecimiento de contraseña.
- Google OAuth.
- Reglas de completitud del perfil.
- Validación e integración final.

La rama `develop` se utiliza para la integración del equipo.
Las funcionalidades se desarrollan en sus respectivas ramas
y se incorporan mediante Pull Request.
