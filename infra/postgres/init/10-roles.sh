#!/bin/sh
# Se ejecuta solo al crear el volumen por primera vez (docker-entrypoint-initdb.d).
# app_owner: dueño del esquema; lo usan las migraciones (0A.3).
# app_rw: rol de la aplicación; sus permisos sobre tablas los otorgan las migraciones (ADR-007).
set -eu

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner_pw="$APP_OWNER_PASSWORD" -v rw_pw="$APP_RW_PASSWORD" -v db="$POSTGRES_DB" <<'SQL'
CREATE ROLE app_owner LOGIN PASSWORD :'owner_pw';
CREATE ROLE app_rw LOGIN PASSWORD :'rw_pw';
ALTER DATABASE :"db" OWNER TO app_owner;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO app_rw;
ALTER SCHEMA public OWNER TO app_owner;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_rw;
SQL
