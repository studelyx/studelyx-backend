# Guía de pruebas de Wallet & Currencies

## 1. Objetivo

Esta guía describe cómo comprobar el módulo de billetera y monedas de Studelyx
mediante pruebas automatizadas y validaciones funcionales con PostgreSQL local.

El procedimiento permite verificar el comportamiento de la aplicación con datos
sintéticos, comprobar la integridad de los balances y recuperar el estado inicial
de la base de pruebas.

También permite comprobar que el registro de usuarios, la consulta de la
billetera y el catálogo de monedas mantienen reglas coherentes.

Documentación relacionada

- [README del backend](../../README.md)
- [Contrato OpenAPI principal](../api/openapi.yaml)
- [Contrato de Wallet & Currencies](../api/wallet-currencies.yaml)
- [Esquema Prisma](../../prisma/schema.prisma)
- [Migraciones versionadas](../../prisma/migrations/)
- [Seed de monedas](../../prisma/seed.ts)
- [Monedas soportadas](../../src/config/supported-currencies.ts)
- [Verificador PostgreSQL](../../scripts/verify-wallet-currencies-postgres.mjs)

## 2. Niveles de validación

| Característica               | Nivel A                | Nivel B               |
| ---------------------------- | ---------------------- | --------------------- |
| Objetivo                     | Desarrollo y regresión | Integración funcional |
| PostgreSQL activo            | No requiere            | Requiere              |
| Consultas a la base          | Simuladas              | Reales                |
| Datos persistentes de prueba | No requiere            | Temporales            |
| Migraciones                  | No requiere            | Preparación inicial   |
| Limpieza selectiva           | No requiere            | Obligatoria           |
| Envíos reales de correo      | Ninguno                | Ninguno               |

El nivel A comprende las secciones 4 a 6 y permite comprobar una instalación
nueva, revisar cambios y detectar regresiones durante el desarrollo.

El nivel B comprende las secciones 7 a 15 y permite verificar la interacción
entre Express, Prisma y PostgreSQL mediante un clúster local independiente.

Completa el nivel A antes de iniciar el nivel B.

Las secciones 16 a 18 contienen recomendaciones de diagnóstico, evidencias,
limitaciones y referencias técnicas.

## 3. Requisitos y compatibilidad

### Herramientas

| Herramienta               | Versión utilizada en la revisión |
| ------------------------- | -------------------------------- |
| Node.js                   | 24.19.0                          |
| npm                       | 11.17.0                          |
| PostgreSQL                | 18.7                             |
| Prisma                    | 7.10.1                           |
| Prisma Client             | 7.10.1                           |
| Prisma Adapter PostgreSQL | 7.10.1                           |
| pg                        | 8.23.1                           |
| tsx                       | 4.23.16                          |
| Vitest                    | 5.1.2                            |
| Supertest                 | 7.3.2                            |

Las dependencias JavaScript se instalan mediante `npm ci` desde el archivo
`package-lock.json` del repositorio.

Conserva las versiones de la revisión durante las comprobaciones. Las
actualizaciones de dependencias deben evaluarse por separado.

El archivo de bloqueo fija las versiones resueltas para esa revisión. Las
dependencias opcionales que se instalan pueden variar según el sistema
operativo y la arquitectura.

En [package.json](../../package.json), `scripts` define los comandos del
proyecto para desarrollo, pruebas y compilación. La propiedad `allowScripts`
establece qué scripts de instalación de dependencias pueden ejecutarse.
Consulta allí los permisos vigentes. Una actualización puede requerir
revisar cada autorización afectada según el procedimiento de la sección 4.

Los comandos de esta guía utilizan Bash. En Windows puedes utilizar Git Bash
con las herramientas de PostgreSQL disponibles en `PATH`.

En macOS y Linux utiliza una sesión Bash y comprueba que los binarios pertenecen
a la instalación de PostgreSQL prevista. Algunas distribuciones requieren añadir
el directorio de binarios al `PATH` de la sesión.

La preparación del clúster descrita en esta guía utiliza PostgreSQL 18.

### Entornos comprobados

| Entorno                                      | Estado de referencia                |
| -------------------------------------------- | ----------------------------------- |
| Windows con Git Bash y Vitest                | Pruebas automatizadas aprobadas     |
| Windows con PowerShell y PostgreSQL 18.7     | Pruebas funcionales aprobadas       |
| Procedimiento funcional completo en Git Bash | Reproducción integral pendiente     |
| macOS                                        | Reproducción pendiente              |
| Linux                                        | Reproducción pendiente              |
| PostgreSQL 16.14                             | Antecedente funcional independiente |

La revisión funcional de referencia utilizó procedimientos locales de PowerShell,
Node.js y PostgreSQL 18.7.

La guía proporciona una alternativa mediante Bash para facilitar la reproducción
en otros equipos. Debe verificarse integralmente en cada entorno antes de
considerarlo compatible.

Los procedimientos personales de PowerShell, las credenciales protegidas mediante
DPAPI y los directorios locales de PostgreSQL quedan fuera del repositorio.

## 4. Preparación del repositorio

Sigue las instrucciones de clonación e instalación del
[README](../../README.md).

Para revisar una funcionalidad antes de su integración en `develop`, utiliza
la rama publicada del PR correspondiente.

Los cambios locales que todavía no se hayan publicado quedan fuera de una
clonación nueva.

Desde la raíz del repositorio, comprueba la revisión y las versiones instaladas.

```bash
git branch --show-current
git log -1 --oneline
node --version
npm --version
```

Si ya instalaste las dependencias de esta revisión siguiendo el README,
continúa con la comprobación de archivos. Para una instalación nueva,
elige una sola modalidad desde la raíz del repositorio.

- **Habitual.** `npm ci` instala las dependencias según `package-lock.json`
  y exige que el archivo de bloqueo sea coherente con `package.json`.
- **Revisión estricta.** `npm ci --no-audit --strict-allow-scripts` sustituye
  al comando habitual. `--no-audit` separa la instalación de la auditoría
  descrita en la sección 5. `--strict-allow-scripts` detiene la instalación
  si hay scripts de instalación pendientes de revisión.

Si queda un permiso pendiente, sigue estos pasos.

1. Identifica la dependencia y su versión.
2. Determina si el proyecto la declara directamente o qué paquete la requiere.
3. Revisa la finalidad del script de instalación.
4. Evalúa si es necesario y compatible con tu plataforma, especialmente
   si el paquete es opcional.
5. Revisa individualmente cada autorización propuesta en `allowScripts`.
6. Tras un cambio autorizado, repite la instalación y las comprobaciones
   correspondientes.

Confirma que la revisión contiene los siguientes archivos.

- `src/config/supported-currencies.ts`
- `docs/api/wallet-currencies.yaml`
- `docs/testing/wallet-currencies.md`
- `scripts/verify-wallet-currencies-postgres.mjs`
- `prisma7.config.ts`

El verificador debe incluir las modalidades `--check-only` y `--run-local`.

Mantén `.env`, contraseñas y credenciales de los servicios externos fuera
del control de versiones.

## 5. Nivel A. Validación automatizada

Este procedimiento utiliza variables temporales dentro de una subshell.

Las direcciones PostgreSQL de prueba utilizan el puerto `1` en loopback.
Las pruebas automatizadas simulan las consultas a PostgreSQL y los servicios
externos.

Se utiliza una ruta de configuración dotenv que debe permanecer ausente.

Ejecuta el siguiente bloque desde la raíz del repositorio.

```bash
(
  set -euo pipefail

  export DOTENV_CONFIG_PATH="$PWD/.env.wallet-ausente"
  test ! -e "$DOTENV_CONFIG_PATH"
  unset DOTENV_CONFIG_OVERRIDE
  export NODE_ENV=test
  export TZ=UTC
  export DATABASE_URL='postgresql://127.0.0.1:1/studelyx_ci'
  export DIRECT_URL="$DATABASE_URL"
  export FRONTEND_URL='http://localhost:5173'
  export REDOCLY_TELEMETRY=off
  export AWS_EC2_METADATA_DISABLED=true

  npx --no-install prisma validate --config prisma7.config.ts
  npx --no-install prisma generate --config prisma7.config.ts

  npm run typecheck:all
  npm test
  npm run build
  npm run format:check
  npm run validate:openapi
)
```

Comprueba inmediatamente el código de salida mediante `echo $?`.

El resultado esperado es `0`.

La generación de Prisma Client y la compilación producen archivos locales
en los directorios configurados por el proyecto.
En una instalación nueva, `prisma generate` crea Prisma Client desde cero
a partir del esquema validado antes de comprobar tipos, ejecutar las pruebas
y compilar. Así puedes comprobar la revisión sin reutilizar un cliente anterior.

Si alguna comprobación falla, revisa el primer error antes de continuar.

### Resultados de referencia

| Conjunto                                | Resultado registrado |
| --------------------------------------- | -------------------: |
| Suite completa de Vitest                |          752 pruebas |
| Archivos de pruebas                     |                   20 |
| Wallet unitarias                        |                    9 |
| Wallet HTTP                             |                   18 |
| Currencies unitarias                    |                    4 |
| Currencies HTTP                         |                   14 |
| Total específico de Wallet & Currencies |                   45 |

Las 45 pruebas del módulo están incluidas en las 752 pruebas automatizadas.

Estas cantidades corresponden a la revisión documentada. Pueden aumentar
cuando se incorporen nuevas funcionalidades y pruebas.

### Comprobaciones complementarias de dependencias

Estas consultas requieren acceso al registro npm correspondiente. Ejecútalas
por separado del bloque local, que utiliza simulaciones y no requiere
credenciales reales de PostgreSQL, Supabase ni AWS.

| Comando                | Finalidad                            | Alcance                | CI actual |
| ---------------------- | ------------------------------------ | ---------------------- | --------- |
| `npm audit`            | Consultar vulnerabilidades conocidas | Árbol auditado         | Sí        |
| `npm audit --omit=dev` | Consultar vulnerabilidades conocidas | Omite desarrollo       | No        |
| `npm audit signatures` | Verificar firmas y procedencia       | Evidencias disponibles | No        |

GitHub Actions ejecuta `npm ci --no-audit` y después `npm audit`. La instalación
estricta de la sección 4 y las dos últimas consultas son controles locales
complementarios que el workflow actual no ejecuta.

- **Sin avisos.** El resultado favorable se limita a las dependencias y al
  momento consultados. Puede haber vulnerabilidades aún desconocidas.
- **Vulnerabilidades reportadas.** Identifica los paquetes afectados y si son
  directos o transitivos. Evalúa su uso, el impacto y la compatibilidad de las
  posibles actualizaciones. Tras aplicar un cambio, ejecuta pruebas de regresión.
- **Error de red o del registro.** La comprobación queda incompleta. Diagnostica
  el acceso y repite la consulta antes de darla por aprobada.
- **Firmas.** Permiten verificar la autenticidad e integridad del paquete
  publicado dentro del sistema de confianza del registro. Una firma válida
  no garantiza que el código sea seguro ni autoriza sus scripts de instalación.
- **Procedencia.** Las declaraciones disponibles permiten verificar información
  sobre el origen o el proceso de publicación. Interpreta su ausencia según
  el paquete, el registro y el contexto de uso.
- **Firma inválida o discrepancia de integridad.** Detén la aceptación de la
  instalación afectada e investiga el origen de la discrepancia.
- **Recuentos distintos.** Antes de comparar con la sección 17, revisa la
  plataforma, la revisión, las dependencias opcionales, el registro y las
  versiones de las herramientas.

## 6. Verificación estática del script PostgreSQL

El archivo `scripts/verify-wallet-currencies-postgres.mjs` admite dos
modalidades explícitas.

| Modalidad      | Comportamiento                                                  |
| -------------- | --------------------------------------------------------------- |
| `--check-only` | Comprueba archivos y migraciones sin conectar a PostgreSQL.     |
| `--run-local`  | Ejecuta las pruebas funcionales sobre la base local autorizada. |

La ejecución sin modalidad debe rechazarse.

Antes de utilizar el verificador, comprueba que la revisión contiene ambos modos.

```bash
(
  set -eu

  archivo=scripts/verify-wallet-currencies-postgres.mjs

  grep -q -- '--check-only' "$archivo"
  grep -q -- '--run-local' "$archivo"

  test -f src/config/supported-currencies.ts

  node --check "$archivo"

  npx --no-install prettier --check "$archivo" docs/testing/wallet-currencies.md

  node "$archivo" --check-only
)
```

El código de salida esperado es `0`.

La revisión de referencia produjo siete comprobaciones correctas.

Los mensajes `Prueba funcional NO EJECUTADA` y `Limpieza NO REQUERIDA`
son normales durante esta modalidad.

La comprobación específica de Prettier permite revisar directamente la guía
y el verificador, independientemente del conjunto de archivos incluido en
el comando general de formato de la revisión seleccionada.

La validación estática permite detectar problemas de sintaxis, formato y
coincidencia de las migraciones con Git.

La integración funcional con PostgreSQL se comprueba en el nivel B.

## 7. Nivel B. Arquitectura del entorno PostgreSQL

Utiliza un clúster independiente del servidor habitual y de las bases compartidas.

| Parámetro               | Valor previsto              |
| ----------------------- | --------------------------- |
| Host                    | `127.0.0.1`                 |
| Puerto temporal         | `55432`                     |
| Base de datos           | `studelyx_wallet_test`      |
| Administrador temporal  | `wallet_cluster_admin`      |
| Rol de aplicación       | `studelyx_wallet_test_user` |
| Esquema                 | `public`                    |
| Zona horaria            | `UTC`                       |
| Codificación            | `UTF8`                      |
| Autenticación           | `SCRAM-SHA-256`             |
| Saldo inicial de prueba | `100.00 USD`                |

El puerto `5432` puede seguir siendo utilizado por la instalación habitual.

Las escrituras y pruebas funcionales de este procedimiento utilizan
exclusivamente el puerto `55432`.

El administrador temporal se utiliza durante la preparación inicial del
clúster y la creación del rol y la base de pruebas.

Las migraciones, el seed y las pruebas funcionales utilizan el rol de
aplicación temporal.

### Precauciones

- Utiliza una cuenta normal del sistema operativo.
- Mantén el directorio del clúster fuera del repositorio.
- Restringe el acceso al directorio de datos y a sus registros.
- Utiliza credenciales independientes para cada rol.
- Evita credenciales personales de Supabase y de bases compartidas.
- Mantén PostgreSQL limitado a la interfaz TCP de loopback.
- Evita sesiones adicionales durante las pruebas funcionales.
- Conserva separados los archivos `.env` del proyecto y del entorno de pruebas.
- Utiliza exclusivamente datos sintéticos.
- Detén el procedimiento ante cualquier diferencia de identidad o inventario.
- Evita operaciones generales de borrado o reinicialización de bases existentes.

El rol de pruebas necesita permisos suficientes para administrar el esquema
de su propia base temporal. Carece de privilegios de superusuario y de
administración general del clúster.

## 8. Preparación del entorno local

### 8.1. Comprobar herramientas y definir directorios

Abre una sesión Bash dedicada a las pruebas desde la raíz del repositorio.

Los siguientes comandos definen directorios bajo el perfil del usuario.

Estas variables deben conservarse durante la preparación, el inicio y el
cierre del clúster.

Los comandos `unset` afectan únicamente a la sesión de terminal actual.

```bash
base="$HOME/.studelyx-wallet-pg18"
datos="$base/data"
registro="$base/logs/postgresql.log"

unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER
unset PGPASSWORD PGOPTIONS PGSERVICE PGSERVICEFILE PGDATA
unset PGSSLMODE PGPASSFILE PGCLIENTENCODING PGTZ

for programa in initdb pg_ctl psql pg_isready pg_controldata; do
  "$programa" --version
done

printf '%s\n' "$datos" "$registro"
```

Comprueba que todas las herramientas están disponibles y corresponden a
la instalación de PostgreSQL prevista.

Verifica las rutas antes de continuar.

Si ya dispones de un clúster de pruebas preparado, utiliza sus rutas reales
en las tres variables anteriores y consulta la sección de reactivación.

Los ejemplos de inicialización están preparados para PostgreSQL 18.

### 8.2. Comprobar puertos en Windows

Opcionalmente, desde Windows PowerShell puedes consultar los puertos del
servidor habitual y del entorno temporal.

```powershell
Get-NetTCPConnection -State Listen |
Where-Object { $_.LocalPort -in @(5432, 55432) } |
Select-Object LocalAddress, LocalPort, OwningProcess
```

Antes de crear un clúster nuevo, el puerto `55432` debe encontrarse disponible.

Si aparece ocupado, identifica el proceso existente antes de continuar.

Conserva operativo el servidor habitual cuando esté siendo utilizado por
otros proyectos.

### 8.3. Inicializar un clúster nuevo

Ejecuta esta sección únicamente durante la primera preparación.

El directorio de destino debe ser nuevo. Si existe un entorno anterior,
detente y comprueba si corresponde reactivarlo.

En Windows utiliza una ubicación privada con permisos restringidos al usuario
responsable y al sistema.

`umask` por sí solo no garantiza las ACL de Windows. Comprueba los permisos
del directorio padre antes de crear el clúster.

```bash
(
  set -eu
  umask 077

  test -n "$base"
  test "$datos" = "$base/data"
  test ! -e "$base"
  test ! -L "$base"

  mkdir "$base"
  mkdir "$base/logs"

  initdb -D "$datos" \
    -U wallet_cluster_admin \
    -W \
    -A scram-sha-256 \
    --encoding=UTF8 \
    --locale=C \
    -c port=55432 \
    -c listen_addresses=127.0.0.1 \
    -c timezone=UTC \
    -c max_connections=30 \
    -c password_encryption=scram-sha-256
)
```

Introduce una contraseña nueva y exclusiva para `wallet_cluster_admin`
cuando lo solicite `initdb`.

Conserva la contraseña mediante un mecanismo seguro de almacenamiento.

La inicialización crea los archivos del servidor temporal dentro de su
propio directorio de datos.

Si la inicialización falla, revisa el contenido del directorio y los mensajes
del proceso antes de repetirla.

## 9. Inicio y reactivación del clúster

Accede a esta sección después de inicializar el clúster o cuando quieras
reactivar uno previamente detenido.

Confirma que las variables `base`, `datos` y `registro` corresponden al
entorno correcto.

El siguiente bloque comprueba el formato de datos, la ausencia de un archivo
PID activo y la disponibilidad inicial del puerto temporal.

```bash
(
  set -euo pipefail
  test -n "$base"
  test "$datos" = "$base/data"
  test "$registro" = "$base/logs/postgresql.log"
  test ! -L "$datos"

  test "$(tr -d '\r\n' < "$datos/PG_VERSION")" = 18
  test ! -e "$datos/postmaster.pid"

  node -e "const s=require('net').createServer();s.on('error',()=>process.exit(1));s.listen(55432,'127.0.0.1',()=>s.close())"

  pg_ctl start \
    -D "$datos" \
    -l "$registro" \
    -w \
    -t 60 \
    -o "-h 127.0.0.1 -p 55432 -c timezone=UTC -c max_connections=30"

  pg_ctl status -D "$datos"

  test "$(sed -n '4p' "$datos/postmaster.pid" | tr -d '\r')" = 55432

  pg_isready \
    -h 127.0.0.1 \
    -p 55432 \
    -U wallet_cluster_admin \
    -d postgres
)
```

Comprueba que el servidor acepta conexiones y utiliza el puerto `55432`.

`pg_isready` permite comprobar la disponibilidad del servidor. Las consultas
SQL posteriores comprueban la identidad de la conexión.

Si existe `postmaster.pid` y el procedimiento se detiene, revisa primero el
estado del servidor.

Evita eliminar manualmente ese archivo.

### Reactivación de un entorno existente

Cuando el clúster ya contiene la base, las migraciones y las cuatro monedas
previstas, conserva los datos existentes.

Omite la inicialización, la creación del rol y la preparación inicial del
esquema.

Después de comprobar las versiones, las rutas, el puerto y la validación
estática, continúa con los requisitos de la sección 12.

Si el repositorio incorpora migraciones nuevas, revisa su compatibilidad con
el verificador antes de aplicar cambios.

Si una ejecución anterior dejó datos sintéticos o una limpieza incompleta,
revisa el inventario antes de iniciar otra prueba.

## 10. Creación inicial del rol y la base

Ejecuta esta sección únicamente sobre un clúster temporal recién inicializado.

Prepara una contraseña aleatoria e independiente para el rol de aplicación.

El verificador requiere exactamente 64 caracteres hexadecimales en minúsculas.

Puedes generar este valor mediante un gestor de contraseñas que permita
configurar el conjunto de caracteres `0123456789abcdef`.

La contraseña administrativa y la contraseña del rol de aplicación deben
ser diferentes.

El siguiente comando solicita inicialmente la contraseña del administrador.

Posteriormente, `\password` solicitará dos veces la contraseña del nuevo rol.

El procedimiento comprueba el destino antes de crear la base.

```bash
psql -X -W -v ON_ERROR_STOP=1 \
  -h 127.0.0.1 \
  -p 55432 \
  -U wallet_cluster_admin \
  -d postgres \
  -c "DO \$\$ BEGIN
    IF host(inet_server_addr()) <> '127.0.0.1'
      OR inet_server_port() <> 55432
      OR current_user <> 'wallet_cluster_admin'
      OR current_database() <> 'postgres'
      OR current_setting('TimeZone') <> 'UTC'
      OR current_setting('server_version_num')::int / 10000 <> 18
      OR current_setting('listen_addresses') <> '127.0.0.1'
      OR current_setting('password_encryption') <> 'scram-sha-256'
      OR pg_is_in_recovery()
      OR EXISTS (SELECT FROM pg_roles WHERE rolname = 'studelyx_wallet_test_user')
      OR EXISTS (
        SELECT FROM pg_database
        WHERE NOT datistemplate AND datname <> 'postgres'
      )
    THEN RAISE EXCEPTION 'Destino inesperado';
    END IF;
  END; \$\$;" \
  -c 'CREATE ROLE studelyx_wallet_test_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS' \
  -c '\password studelyx_wallet_test_user' \
  -c 'CREATE DATABASE studelyx_wallet_test OWNER studelyx_wallet_test_user' \
  -c 'REVOKE ALL ON DATABASE studelyx_wallet_test FROM PUBLIC' \
  -c 'ALTER ROLE studelyx_wallet_test_user LOGIN'
```

El resultado esperado incluye la creación del rol y de la base, la revocación
de permisos generales y la habilitación del inicio de sesión.

El rol de aplicación queda configurado con las siguientes restricciones.

| Privilegio                     | Estado esperado |
| ------------------------------ | --------------- |
| Inicio de sesión               | Permitido       |
| Superusuario                   | Deshabilitado   |
| Creación de bases              | Deshabilitada   |
| Administración de roles        | Deshabilitada   |
| Replicación                    | Deshabilitada   |
| Omisión de políticas RLS       | Deshabilitada   |
| Propiedad de la base de prueba | Permitida       |

La creación de una base PostgreSQL requiere comandos independientes.

Si el procedimiento se interrumpe, revisa qué operaciones se completaron
antes de repetirlo.

Conserva ambas credenciales fuera del repositorio.

## 11. Migraciones y carga inicial de monedas

Ejecuta esta sección únicamente durante la preparación inicial de una base
vacía autorizada.

El procedimiento establece `DATABASE_URL` y `DIRECT_URL` dentro de una subshell
y utiliza el rol temporal de aplicación.

El cliente Prisma debe haberse generado durante el nivel A.

Antes de continuar, verifica que las herramientas PostgreSQL y las conexiones
corresponden al entorno temporal.

### Comprobaciones del procedimiento

El bloque realiza las siguientes operaciones en orden.

1. Comprueba las variables y el puerto del clúster temporal.
2. Solicita la contraseña del rol de aplicación.
3. Comprueba el destino y los privilegios del rol mediante SQL.
4. Comprueba la ausencia de otros clientes detectables.
5. Comprueba que el esquema `public` esté vacío.
6. Ejecuta las migraciones versionadas mediante Prisma.
7. Comprueba el estado de las migraciones.
8. Verifica las 15 tablas y el historial esperado.
9. Comprueba que todavía no existan monedas ni datos funcionales.
10. Ejecuta el primer seed.
11. Comprueba el catálogo y registra sus fechas de creación en memoria.
12. Ejecuta el segundo seed.
13. Compara ambos inventarios y comprueba las otras 13 tablas.

Las consultas de inventario utilizan transacciones de solo lectura.

Las migraciones y el seed realizan escrituras en la base temporal autorizada.

```bash
(
  set -euo pipefail
  set +x

  test -n "$base"
  test "$datos" = "$base/data"
  test -f "$datos/postmaster.pid"
  test "$(sed -n '4p' "$datos/postmaster.pid" | tr -d '\r')" = 55432

  export NODE_ENV=test TZ=UTC PORT=3000
  export FRONTEND_URL=http://localhost:5173
  export DOTENV_CONFIG_PATH="$base/ausente.env"

  test ! -e "$DOTENV_CONFIG_PATH"
  unset DOTENV_CONFIG_OVERRIDE

  read -rs -p 'Clave del rol de pruebas: ' clave
  printf '\n'

  [[ $clave =~ ^[a-f0-9]{64}$ ]] || exit 1

  export DATABASE_URL="postgresql://studelyx_wallet_test_user:$clave@127.0.0.1:55432/studelyx_wallet_test"
  export DIRECT_URL="$DATABASE_URL"

  unset clave

  revisar_wallet() {
    node --input-type=commonjs - "$1" <<'NODE'
const { Client } = require('pg');
const assert = require('node:assert/strict');

const fase = process.argv[2];

const db = new Client({
  connectionString: process.env.DIRECT_URL,
  connectionTimeoutMillis: 5000,
  statement_timeout: 10000
});

const vacias = [
  'AuthRateLimit', 'AuthRefreshToken', 'AuthSession', 'Balance',
  'EmailVerificationToken', 'ExchangeRate', 'Notification', 'OAuthAccount',
  'PasswordResetToken', 'Transaction', 'TransferRequest', 'User', 'Wallet'
];

const migraciones = [
  '20261218021533_init',
  '20261219040000_add_transaction_enums',
  '20261219050000_wallet_features_and_integrity',
  '20261221160000_auth_sessions_and_password_reset',
  '20261224200000_add_auth_rate_limit'
];

const esperado = [
  ['ARS', 'Peso argentino', '$', 2, true],
  ['COP', 'Peso colombiano', '$', 2, true],
  ['PEN', 'Sol peruano', 'S/', 2, true],
  ['USD', 'Dólar estadounidense', '$', 2, true]
];

async function filas(sql) {
  return (await db.query(sql)).rows;
}

async function revisar() {
  assert.ok(['vacia', 'migrada', 'cargada'].includes(fase));

  await db.connect();

  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

  const [destino] = await filas(`
    SELECT current_database() = 'studelyx_wallet_test'
      AND current_user = 'studelyx_wallet_test_user'
      AND host(inet_server_addr()) = '127.0.0.1'
      AND inet_server_port() = 55432
      AND current_setting('server_version_num')::int / 10000 = 18
      AND current_setting('TimeZone') = 'UTC'
      AND current_setting('server_encoding') = 'UTF8'
      AND current_schema() = 'public'
      AND NOT pg_is_in_recovery()
      AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND NOT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND (backend_type = 'client backend' OR backend_type IS NULL)
      ) AS ok
    FROM pg_roles WHERE rolname = current_user
  `);

  assert.equal(destino?.ok, true, 'Destino, rol u otras sesiones');

  if (fase === 'vacia') {
    const objetos = await filas(`
      SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace
      UNION ALL
      SELECT 1 FROM pg_type WHERE typnamespace = 'public'::regnamespace
      UNION ALL
      SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
    `);

    assert.equal(objetos.length, 0, 'El esquema contiene objetos');
    return;
  }

  const tablas = await filas(`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  `);

  assert.deepEqual(
    tablas.map(t => t.tablename).sort(),
    [...vacias, 'Currency', '_prisma_migrations'].sort(),
    'Inventario de 15 tablas'
  );

  const historial = await filas(`
    SELECT migration_name, finished_at IS NOT NULL AND rolled_back_at IS NULL
      AND applied_steps_count = 1 AS ok
    FROM public."_prisma_migrations" ORDER BY migration_name
  `);

  assert.deepEqual(
    historial.map(m => m.migration_name),
    migraciones,
    'Historial'
  );

  assert.ok(
    historial.every(m => m.ok),
    'Migracion incompleta o revertida'
  );

  for (const tabla of vacias) {
    const datos = await filas(
      'SELECT 1 FROM public."' + tabla + '" LIMIT 1'
    );

    assert.equal(datos.length, 0, 'Se esperaba vacia ' + tabla);
  }

  const monedas = await filas(`
    SELECT code, name, symbol, "decimalPlaces", active, "createdAt"::text AS alta
    FROM public."Currency" ORDER BY code
  `);

  if (fase === 'migrada') {
    assert.equal(monedas.length, 0, 'Hay monedas antes del seed');
    return;
  }

  assert.deepEqual(
    monedas.map(m => [m.code, m.name, m.symbol, m.decimalPlaces, m.active]),
    esperado,
    'Catalogo distinto al previsto'
  );

  assert.ok(monedas.every(m => m.alta), 'Falta fecha de creacion');

  return JSON.stringify(monedas);
}

(async () => {
  try {
    const resultado = await revisar();

    await db.query('COMMIT');

    if (resultado) process.stdout.write(resultado);
  } finally {
    await db.end();
  }
})().catch(error => {
  console.error('Fallo en', fase, error.code === 'ERR_ASSERTION'
    ? error.message.split('\n')[0] : 'Revisa la conexion y el esquema');

  process.exitCode = 1;
});
NODE
  }

  revisar_wallet vacia

  echo '[OK] Destino temporal y esquema vacio'

  npx --no-install prisma migrate deploy --config prisma7.config.ts
  npx --no-install prisma migrate status --config prisma7.config.ts

  revisar_wallet migrada

  echo '[OK] 15 tablas, cinco migraciones y cero monedas'

  node --import tsx prisma/seed.ts

  primero=$(revisar_wallet cargada)

  test -n "$primero"

  echo '[OK] Primer seed y cuatro monedas activas'

  node --import tsx prisma/seed.ts

  segundo=$(revisar_wallet cargada)

  if [[ "$primero" != "$segundo" ]]; then
    echo 'El catalogo o las fechas de creacion cambiaron' >&2
    exit 1
  fi

  echo '[OK] Segundo seed, catalogo y fechas conservados, 13 tablas vacias'
)
```

Comprueba inmediatamente el código de salida mediante `echo $?`.

El resultado esperado es `0`.

Si las migraciones se aplicaron y una comprobación posterior falla, conserva
el entorno y revisa el estado alcanzado antes de continuar.

El procedimiento de preparación inicial exige un esquema vacío. Evita repetir
el bloque completo sobre una base parcialmente preparada.

### Migraciones esperadas

| Migración                                         | Finalidad               |
| ------------------------------------------------- | ----------------------- |
| `20261218021533_init`                             | Estructura inicial      |
| `20261219040000_add_transaction_enums`            | Tipos de operaciones    |
| `20261219050000_wallet_features_and_integrity`    | Billetera e integridad  |
| `20261221160000_auth_sessions_and_password_reset` | Sesiones y recuperación |
| `20261224200000_add_auth_rate_limit`              | Límites de solicitudes  |

Las cinco migraciones deben aparecer finalizadas, sin reversión y con el
número de pasos aplicado previsto para esta revisión.

El verificador funcional comprueba adicionalmente las huellas de las
migraciones y su equivalencia con los archivos versionados.

Los criterios de pasos aplicados difieren. La preparación inicial de esta
revisión exige exactamente un paso por migración (`applied_steps_count = 1`).
El verificador funcional acepta una cantidad positiva (`row.steps > 0`) y
comprueba el historial, la finalización, la ausencia de reversión y la
correspondencia de los checksums.

### Catálogo esperado

| Código | Moneda               | Símbolo | Decimales | Activa |
| ------ | -------------------- | ------- | --------: | ------ |
| ARS    | Peso argentino       | $       |         2 | Sí     |
| COP    | Peso colombiano      | $       |         2 | Sí     |
| PEN    | Sol peruano          | S/      |         2 | Sí     |
| USD    | Dólar estadounidense | $       |         2 | Sí     |

El catálogo se comprueba después de cada ejecución del seed.

El procedimiento compara los siguientes campos.

- `code`
- `name`
- `symbol`
- `decimalPlaces`
- `active`
- `createdAt`

El campo `updatedAt` puede cambiar durante una operación de actualización
mediante `upsert` y queda fuera de la comparación de identidad.

La segunda ejecución debe conservar el catálogo funcional y las fechas de
creación sin introducir duplicados.

El seed mantiene el estado de actividad de las monedas existentes.

En una base nueva se esperan las cuatro monedas activas.

### Inventario inicial

| Componente                | Cantidad |
| ------------------------- | -------: |
| Tablas del esquema public |       15 |
| Migraciones aplicadas     |        5 |
| Monedas activas           |        4 |
| Otras tablas vacías       |       13 |
| Usuarios                  |        0 |
| Billeteras                |        0 |
| Balances                  |        0 |

Las únicas tablas con registros antes de la prueba funcional deben ser
`Currency` y `_prisma_migrations`.

El verificador requiere este estado inicial para evitar interferencias con
información ajena a las pruebas.

La revisión de referencia comprobó también 50 índices válidos y preparados,
además de las restricciones declaradas en las migraciones.

La comprobación detallada de índices y restricciones pertenece al procedimiento
de referencia utilizado durante la revisión técnica.

## 12. Ejecución funcional

### 12.1. Requisitos previos

Comprueba que se cumplen las siguientes condiciones.

- El nivel A y la validación estática finalizaron correctamente.
- El servidor temporal escucha exclusivamente en `127.0.0.1:55432` para TCP.
- La base y el rol son los previstos.
- Las cinco migraciones están aplicadas.
- Las cuatro monedas están activas.
- La base está libre de usuarios y operaciones previas.
- No existen otras aplicaciones conectadas a la base de pruebas.
- El verificador corresponde a la revisión que se está evaluando.

El procedimiento requiere la credencial del rol `studelyx_wallet_test_user`.

Quienes dispongan de un supervisor local con credenciales protegidas mediante
DPAPI pueden utilizarlo para proporcionar la variable temporal de la prueba.

El supervisor debe corresponder al equipo y al usuario que protegieron la
credencial.

Evita compartir archivos DPAPI o contraseñas entre integrantes.

### 12.2. Ejecución desde Bash

Para una instalación preparada mediante esta guía, introduce la contraseña
del rol de pruebas cuando se solicite.

El bloque utiliza una subshell para limitar la duración de las variables
de entorno.

```bash
(
  set -euo pipefail
  set +x

  archivo=scripts/verify-wallet-currencies-postgres.mjs

  grep -q -- '--run-local' "$archivo"
  grep -q -- '--check-only' "$archivo"

  unset DATABASE_URL DIRECT_URL PGPASSWORD PGHOST PGPORT PGSERVICE
  unset DOTENV_CONFIG_OVERRIDE

  export NODE_ENV=test
  export TZ=UTC

  read -rs -p 'Clave del rol de pruebas: ' WALLET_TEST_PASSWORD
  printf '\n'

  [[ $WALLET_TEST_PASSWORD =~ ^[a-f0-9]{64}$ ]] || exit 1

  export WALLET_TEST_PASSWORD

  node --import tsx "$archivo" --run-local
)
```

Comprueba inmediatamente el código de salida mediante `echo $?`.

Durante la ejecución evita iniciar otros procesos sobre la base temporal
o interrumpir el verificador.

El script configura las conexiones locales, utiliza secretos temporales
y prepara los usuarios mediante los servicios internos de autenticación.

Las consultas de billetera y monedas utilizan la aplicación Express mediante
Supertest.

Las pruebas funcionales modifican datos temporales dentro de la base
autorizada y realizan una limpieza selectiva al finalizar.

## 13. Cobertura funcional

### Registro y billeteras

- Creación de dos cuentas sintéticas independientes.
- Creación automática de una billetera para cada usuario.
- Creación de los cuatro balances soportados.
- Asignación de 100 USD en el entorno de prueba.
- Asignación de cero a los otros tres balances.
- Exclusión de monedas adicionales durante la creación de balances.

### Autenticación y autorización

| Escenario                                     | Resultado esperado |
| --------------------------------------------- | ------------------ |
| Cuenta activa, verificada y autenticada       | HTTP 200           |
| Solicitud sin Bearer                          | HTTP 401           |
| Solicitud únicamente con cookie de renovación | HTTP 401           |
| Cuenta inactiva                               | HTTP 403           |
| Cuenta sin verificar                          | HTTP 403           |
| Sesión vencida                                | HTTP 401           |
| Sesión revocada                               | HTTP 401           |
| Billetera inexistente                         | HTTP 404           |

Las rutas protegidas requieren un token Bearer válido y una sesión vigente.

El verificador comprueba que los identificadores enviados mediante parámetros
de consulta no permiten seleccionar una billetera ajena.

También comprueba que la consulta de una billetera inexistente devuelve
`WALLET_NOT_FOUND` sin crear una nueva.

### Precisión de importes

Los balances utilizan registros PostgreSQL con precisión decimal de 20 dígitos
y escala de 8 decimales.

| Escenario            | Valor de referencia     |
| -------------------- | ----------------------- |
| Saldo cero           | `0.00000000`            |
| Saldo inicial USD    | `100.00000000`          |
| Mínimo positivo      | `0.00000001`            |
| Máximo representable | `999999999999.99999999` |

La respuesta HTTP transporta los importes como cadenas de texto con ocho
decimales fijos.

El frontend debe conservar el importe original y utilizar `decimalPlaces`
para su presentación.

Evita conversiones que introduzcan pérdida de precisión durante los cálculos
monetarios.

### Catálogo de monedas

- Exclusión de EUR aunque se encuentre activo en la base temporal.
- Orden alfabético de los códigos.
- Exclusión de monedas inactivas del catálogo.
- Conservación de los balances existentes de monedas inactivas.
- Respuesta HTTP 200 con una lista vacía si ninguna moneda está disponible.
- Independencia del catálogo respecto de parámetros de consulta adicionales.

La ruta `GET /api/currencies` devuelve las monedas soportadas y activas.

La ruta `GET /api/wallet` conserva los balances persistidos de la billetera
autenticada.

Una moneda inactiva puede conservar un saldo visible en la billetera aunque
haya dejado de estar disponible en el catálogo.

### Valorización

La revisión S1-04 devuelve los balances disponibles junto con el estado
de valoración pendiente.

```json
{
  "totalUsd": null,
  "totalUsdReason": "RATES_UNAVAILABLE"
}
```

Estos campos pertenecen al objeto `data` de la respuesta de billetera.

El frontend debe mostrar los saldos individuales e indicar que la valoración
consolidada está pendiente.

El valor `null` representa la ausencia de una valoración disponible.

La valoración consolidada depende de la integración futura del servicio
de tasas de cambio de S1-08.

Cuando se implemente dicha integración, deberán comprobarse también la
disponibilidad, vigencia y precisión de las tasas necesarias.

### Integridad de las consultas

Las consultas satisfactorias deben incluir `Cache-Control: no-store`
y conservar el contenido de las tablas durante las operaciones de lectura.

El verificador compara el contenido de las 15 tablas antes y después del
grupo principal de lecturas y comprobaciones de aislamiento. La comparación
abarca el grupo completo.

Para cada respuesta satisfactoria procesada por el auxiliar de lectura, se
comprueban el estado HTTP 200, la cabecera `Cache-Control: no-store` y la
ausencia de `Set-Cookie`. Los escenarios de error tienen comprobaciones
específicas, como el estado HTTP 404 y el código `WALLET_NOT_FOUND`
cuando falta la billetera.

## 14. Resultados esperados y limpieza

En la revisión de referencia se obtuvieron los siguientes resultados.

```text
Prueba funcional APROBADA
Limpieza CONFIRMADA
Comprobaciones correctas 72
Resultado global CORRECTO
```

El código de salida esperado es `0`.

El número de comprobaciones puede aumentar en revisiones posteriores.

Las 72 comprobaciones corresponden al conjunto ejecutado durante la prueba
funcional de referencia.

El verificador realiza una limpieza selectiva de los usuarios sintéticos,
sus billeteras, balances y sesiones.

También restaura las monedas modificadas y elimina la moneda adicional
utilizada durante la prueba.

La comprobación final compara el contenido de las 15 tablas con el inventario
registrado antes de los cambios.

### Criterios de aceptación

- Prueba funcional aprobada.
- Limpieza confirmada.
- Resultado global correcto.
- Código de salida igual a cero.
- Conservación de las cinco migraciones.
- Conservación de las cuatro monedas originales.
- Ausencia de usuarios y operaciones sintéticas residuales.
- Recuperación del contenido inicial de las 15 tablas.

### Tratamiento de una interrupción

Si aparece `Limpieza NO CONFIRMADA`, conserva el identificador de ejecución
y revisa el inventario antes de repetir.

Una interrupción inesperada puede impedir que se complete la limpieza.

Evita utilizar operaciones generales de borrado para resolver el incidente.

Identifica los registros que pertenecen exclusivamente a la ejecución
interrumpida antes de considerar una intervención correctiva.

## 15. Cierre controlado y conservación

Finaliza las aplicaciones conectadas al clúster temporal antes de detenerlo.

Confirma que las variables de directorio corresponden al entorno preparado
en esta guía.

Comprueba el estado, el directorio de datos y el puerto antes de enviar
la solicitud de apagado.

El procedimiento verifica la identidad del directorio mediante el archivo
`postmaster.pid` y comprueba el puerto temporal.

```bash
(
  set -euo pipefail

  test -n "$base"
  test "$datos" = "$base/data"
  test ! -L "$datos"

  pg_ctl status -D "$datos"

  node --input-type=commonjs - "$datos" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');

const dir = fs.realpathSync(process.argv[2]);

const lines = fs.readFileSync(
  path.join(dir, 'postmaster.pid'),
  'utf8'
).split(/\r?\n/);

if (
  lines[3] !== '55432' ||
  path.relative(fs.realpathSync(lines[1]), dir) !== ''
) {
  process.exit(1);
}

console.log('PID temporal', lines[0]);
NODE

  pg_ctl stop -D "$datos" -m smart -w -t 60

  test ! -e "$datos/postmaster.pid"

  estado=0

  pg_ctl status -D "$datos" || estado=$?

  test "$estado" -eq 3

  LC_ALL=C LANGUAGE=C pg_controldata -D "$datos" |
    tr -d '\r' |
    grep -E '^Database cluster state:[[:blank:]]+shut down[[:blank:]]*$'
)
```

Comprueba inmediatamente el código de salida mediante `echo $?`.

El resultado esperado del bloque completo es `0`.

El modo `smart` espera a que finalicen las sesiones existentes.

Una vez detenido el clúster, `pg_ctl status` devuelve el código `3`.

El bloque anterior contempla este resultado como parte de la comprobación.

El estado interno esperado es `shut down`.

La salida de `pg_controldata` se solicita en inglés y se normalizan los
retornos de carro para admitir los finales de línea LF y CRLF.

Si la herramienta devuelve sus mensajes traducidos pese a la configuración
regional solicitada, revisa manualmente la salida antes de concluir que el
apagado falló.

Si el comando supera el tiempo de espera, comprueba el estado del servidor
antes de realizar otra intervención. El apagado puede continuar en segundo plano.

### Elementos conservados

- Directorio de datos.
- Base `studelyx_wallet_test`.
- Rol de aplicación.
- Migraciones aplicadas.
- Catálogo de monedas.
- Configuración del servidor.
- Registro de PostgreSQL.
- Credenciales almacenadas de forma independiente.

El cierre controlado conserva los archivos del clúster para futuras pruebas.

Para futuras ejecuciones utiliza la sección de inicio y reactivación.

Si dispones de un servidor habitual en el puerto `5432`, puedes comprobar
su disponibilidad mediante el siguiente comando.

```bash
pg_isready -h 127.0.0.1 -p 5432 -U postgres -d postgres
```

Esta última comprobación es opcional y corresponde al servidor habitual.

## 16. Diagnóstico de problemas frecuentes

| Situación                        | Acción recomendada                                                  |
| -------------------------------- | ------------------------------------------------------------------- |
| Herramientas PostgreSQL ausentes | Revisa la instalación y el directorio de binarios.                  |
| Puerto 55432 ocupado             | Identifica el proceso y comprueba si el clúster ya está activo.     |
| Existe el directorio de datos    | Revisa el estado existente antes de inicializar.                    |
| Autenticación fallida            | Comprueba el rol, la base y la contraseña utilizada.                |
| Credencial con formato inválido  | Verifica los 64 caracteres hexadecimales en minúsculas.             |
| Error de Prisma Client           | Genera el cliente con `prisma7.config.ts`.                          |
| Migraciones pendientes           | Revisa el destino y el historial antes de aplicar cambios.          |
| Checksum diferente               | Compara las migraciones con Git y revisa los finales de línea.      |
| Monedas inactivas                | Comprueba el catálogo y recuerda que el seed conserva la actividad. |
| Usuarios existentes              | Utiliza una base aislada con el inventario previsto.                |
| Otras sesiones detectadas        | Cierra las aplicaciones conectadas a la base temporal.              |
| Verificador sin modalidades      | Comprueba la rama y el commit seleccionado.                         |
| Limpieza incompleta              | Conserva la evidencia y revisa los registros asociados a la prueba. |
| Apagado pendiente                | Revisa las sesiones y el estado de `pg_ctl`.                        |
| Esquema con objetos existentes   | Revisa si la preparación inicial ya se ejecutó.                     |
| Historial inesperado             | Comprueba las migraciones aplicadas y la revisión seleccionada.     |
| Catálogo distinto al previsto    | Compara las monedas con `prisma/seed.ts`.                           |
| Fechas de creación diferentes    | Revisa si el segundo seed reemplazó registros existentes.           |
| Salida traducida de PostgreSQL   | Revisa la configuración regional y el estado real del clúster.      |

### Finales de línea

Los archivos de migración pueden presentar finales de línea LF o CRLF
según la configuración local de Git.

El verificador comprueba la equivalencia del contenido SQL con la revisión
versionada y contempla ambas representaciones al verificar las huellas.

Evita modificar manualmente el historial de migraciones para resolver
diferencias de configuración.

### Errores durante la preparación

Si la preparación falla después de aplicar migraciones o ejecutar un seed,
conserva el estado alcanzado.

Identifica la última operación completada correctamente y revisa el inventario.

La preparación inicial requiere una base vacía y puede rechazar correctamente
una repetición sobre una base que ya contiene objetos.

Evita ejecutar `prisma migrate reset` sobre entornos compartidos o sobre
bases cuyo contenido deba conservarse.

## 17. Evidencias y limitaciones

Los resultados del 29 de diciembre de 2026 corresponden al entorno y a la
revisión evaluados. Las cantidades pueden variar en futuras instalaciones.

### Pruebas automatizadas

Vitest aprobó 752 pruebas en 20 archivos, sin fallos ni pruebas omitidas o
pendientes. El total incluye las 45 de Wallet & Currencies (13 unitarias y
32 HTTP) desglosadas en la sección 5. También se comprobaron selecciones de
94 pruebas de registro y 146 de autenticación y sesiones. Estos subconjuntos
ya están incluidos en el total.

### Integración funcional con PostgreSQL

La ejecución supervisada en Windows utilizó un clúster temporal independiente
de PostgreSQL 18.7 con escucha exclusiva en `127.0.0.1:55432`.

- **Preparación.** Se verificaron cinco migraciones aplicadas, ninguna pendiente,
  15 tablas y 50 índices. Dos ejecuciones satisfactorias del seed conservaron
  las cuatro monedas activas.
- **Verificador funcional.** Se aprobaron 72 comprobaciones independientes de
  Vitest sobre el catálogo, las consultas HTTP, el aislamiento y la integridad
  de los datos. La limpieza selectiva recuperó el contenido inicial de las
  15 tablas y dejó cero usuarios.
- **Cierre.** Se confirmó el apagado limpio del clúster temporal y se conservó
  el servidor PostgreSQL habitual.

Las 43 comprobaciones funcionales de PostgreSQL 16.14 corresponden a un
antecedente independiente.

### Instalación limpia y reproducibilidad independiente

En el mismo ordenador Windows se preparó una copia Git local independiente
con historial limitado y sin remotos. Se trasladaron los 13 cambios locales
pendientes de publicación. La copia empezó sin el `.env` original, sin
`node_modules`, sin `dist` y sin Prisma Client generado.

Antes de actualizar el README se comprobó la equivalencia de 76 archivos
(74 versionados y 2 nuevos). En la comparación posterior a esa actualización,
solo difería `README.md` y los otros 75 archivos seguían idénticos.

Se ejecutó `npm ci --no-audit --strict-allow-scripts` en la copia y se
conservó la integridad del proyecto original.

- **Instalación.** Se instalaron 342 paquetes sin problemas reportados en el
  árbol. Se verificaron 21 dependencias directas (9 de producción y 12 de
  desarrollo) y 6 herramientas locales. Había 5 permisos de instalación declarados.
- **Generación y validación.** Se validó el esquema y se generó Prisma Client
  desde cero con 14 modelos. Se aprobaron TypeScript, Prettier, OpenAPI, la
  comprobación estática del verificador PostgreSQL y las 752 pruebas automatizadas.
- **Compilación.** Se compilaron 54 archivos JavaScript y se comprobó la
  sintaxis de los 54.

### Auditorías de dependencias y procedencia

En la copia independiente, tanto `npm audit` como `npm audit --omit=dev`
reportaron cero vulnerabilidades conocidas. Con `npm audit signatures` se
verificaron 342 firmas de registro y 93 declaraciones de procedencia.

Estos recuentos no acreditan procedencia para todos los paquetes ni garantizan
la seguridad futura. Consulta la sección 5 para interpretar los resultados.

### Alcance y limitaciones

Las pruebas documentadas cubren el comportamiento del backend y su integración
con PostgreSQL local.

Permanecen pendientes las siguientes validaciones independientes.

- Reproducción desde GitHub tras publicar los cambios y en otros ordenadores.
- Ejecución de GitHub Actions sobre los cambios pendientes.
- Reproducción integral del procedimiento Bash en Windows.
- Validación integral de compatibilidad con macOS y Linux.
- Flujo completo de autenticación desde el navegador.
- Entrega real de correos mediante Amazon SES.
- Integración del dashboard con el frontend.
- Persistencia de sesiones en los dominios definitivos.
- Configuración definitiva de dominios, cookies y proxies.
- Identificación de la IP del cliente detrás de proxies.
- Integración de tasas de cambio.
- Valoración consolidada de la billetera.
- Operaciones de cambio e historial.
- Validación del despliegue final.

La ejecución funcional de Wallet & Currencies descrita en esta guía queda
limitada al entorno local de pruebas.

Las validaciones sobre Supabase y otros entornos compartidos requieren
procedimientos independientes y coordinación previa.

## 18. Referencias técnicas

- [PostgreSQL 18 — initdb](https://www.postgresql.org/docs/18/app-initdb.html)
- [PostgreSQL 18 — pg_ctl](https://www.postgresql.org/docs/18/app-pg-ctl.html)
- [PostgreSQL 18 — psql](https://www.postgresql.org/docs/18/app-psql.html)
- [PostgreSQL 18 — pg_isready](https://www.postgresql.org/docs/18/app-pg-isready.html)
- [PostgreSQL 18 — pg_controldata](https://www.postgresql.org/docs/18/app-pgcontroldata.html)
- [PostgreSQL 18 — Server Shutdown](https://www.postgresql.org/docs/18/server-shutdown.html)
- [Prisma — migrate deploy](https://www.prisma.io/docs/cli/migrate/deploy)
- [Prisma — migrate status](https://www.prisma.io/docs/cli/migrate/status)
- [Prisma — Seeding](https://www.prisma.io/docs/orm/prisma-migrate/workflows/seeding)
