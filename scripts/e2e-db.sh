#!/usr/bin/env bash
# Base desechable para los E2E (W-29): un solo contenedor de PostgreSQL en tmpfs, migrado y con el
# seed ficticio. Las contraseñas se generan en cada corrida y DATABASE_URL se agrega al archivo de
# entorno indicado (en CI, $GITHUB_ENV). Requiere `pnpm --filter @sisrep/api... build`.
# Uso: scripts/e2e-db.sh <archivo de entorno> [puerto]
set -euo pipefail
env_file=$1
port=${2:-55432}
name=sisrep-e2e-db
gen() { node -e "process.stdout.write(require('node:crypto').randomBytes(18).toString('hex'))"; }
export POSTGRES_PASSWORD APP_OWNER_PASSWORD APP_RW_PASSWORD SEED_DEV_PASSWORD
POSTGRES_PASSWORD=$(gen) APP_OWNER_PASSWORD=$(gen) APP_RW_PASSWORD=$(gen) SEED_DEV_PASSWORD=$(gen)
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  for value in "$POSTGRES_PASSWORD" "$APP_OWNER_PASSWORD" "$APP_RW_PASSWORD" "$SEED_DEV_PASSWORD"; do
    echo "::add-mask::$value"
  done
fi

# En Git Bash de Windows, Docker necesita la ruta C:/…; en Linux, `pwd -W` no existe.
init_dir="$(pwd -W 2>/dev/null || pwd)/infra/postgres/init"
MSYS_NO_PATHCONV=1 docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_DB=sisrep -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD \
  -e APP_OWNER_PASSWORD -e APP_RW_PASSWORD \
  -v "$init_dir:/docker-entrypoint-initdb.d:ro" -p "127.0.0.1:$port:5432" postgres:17-alpine >/dev/null

# La imagen arranca, corre los scripts de init y reinicia: se espera a la segunda vez que está lista.
for _ in $(seq 1 120); do
  if docker logs "$name" 2>&1 | grep -q 'PostgreSQL init process complete' &&
    docker exec "$name" pg_isready -h 127.0.0.1 -U postgres -d sisrep >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

export MIGRATION_DATABASE_URL="postgres://app_owner:$APP_OWNER_PASSWORD@127.0.0.1:$port/sisrep"
export DATABASE_URL="postgres://app_rw:$APP_RW_PASSWORD@127.0.0.1:$port/sisrep"
pnpm --filter @sisrep/db migrate
# El seed exige NODE_ENV=development. Su salida no se muestra: nombra contraseñas ficticias.
NODE_ENV=development pnpm --filter @sisrep/api seed:dev -- --yes-dev-seed >/dev/null
echo "DATABASE_URL=$DATABASE_URL" >>"$env_file"
echo "Base de los E2E lista en el puerto $port."
