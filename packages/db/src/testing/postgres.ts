import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { resetDatabase, runMigrations } from '../migrate.js';
import { createLocalTestDatabase, localAdminUrl } from './local-postgres.js';

// PostgreSQL real con el mismo script de roles que docker-compose (infra/postgres/init). Con
// DATABASE_URL apuntando a un PostgreSQL local, en cambio, una base temporal por llamada en ese
// servidor, sin Docker (local-postgres.ts).
const initScript = fileURLToPath(
  new URL('../../../../infra/postgres/init/10-roles.sh', import.meta.url),
);

export const TEST_PASSWORDS = { app_owner: 'test_owner', app_rw: 'test_rw' } as const;
export type TestRole = keyof typeof TEST_PASSWORDS;

export interface TestDatabase {
  // El contenedor, o con DATABASE_URL la base temporal: stop() la borra. getConnectionUri() da el
  // superusuario de un clúster propio: en modo local no hay (local-postgres.ts, LOCAL_EXCLUDED).
  container: { stop(): Promise<unknown>; getConnectionUri(): string };
  url(role: TestRole): string;
  connect(role: TestRole): Promise<pg.Client>;
  // Aplican las migraciones reales como app_owner, igual que `pnpm db:migrate` / `db:reset`.
  migrate(): Promise<void>;
  reset(): Promise<void>;
}

function testDatabase(
  container: TestDatabase['container'],
  url: (role: TestRole) => string,
): TestDatabase {
  return {
    container,
    url,
    async connect(role) {
      const client = new pg.Client({ connectionString: url(role) });
      await client.connect();
      return client;
    },
    migrate: () => runMigrations(url('app_owner')),
    reset: () => resetDatabase(url('app_owner')),
  };
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const adminUrl = localAdminUrl();
  if (adminUrl) {
    const local = await createLocalTestDatabase(adminUrl);
    const container = {
      stop: () => local.stop(),
      getConnectionUri(): string {
        throw new Error(
          'Con DATABASE_URL no hay un clúster propio: esta suite corre solo con Testcontainers.',
        );
      },
    };
    return testDatabase(container, (role) => local.url(role));
  }

  const container = await new PostgreSqlContainer('postgres:17-alpine')
    .withDatabase('sisrep')
    .withEnvironment({
      APP_OWNER_PASSWORD: TEST_PASSWORDS.app_owner,
      APP_RW_PASSWORD: TEST_PASSWORDS.app_rw,
    })
    .withCopyFilesToContainer([
      { source: initScript, target: '/docker-entrypoint-initdb.d/10-roles.sh', mode: 0o755 },
    ])
    // Con Docker lento (Docker Desktop recién arrancado en Windows), el initdb solo puede pasar los
    // 120 s por defecto. SISREP_TEST_DB_STARTUP_MS lo alarga en local; CI no lo usa.
    .withStartupTimeout(Number(process.env.SISREP_TEST_DB_STARTUP_MS ?? 120_000))
    .start()
    .catch((error: unknown) => {
      // Sin Docker, Testcontainers solo dice "Could not find a working container runtime strategy".
      if (String(error).includes('container runtime')) {
        throw new Error(
          'Este test levanta PostgreSQL con Testcontainers y necesita Docker corriendo. Sin Docker, ' +
            'corre solo los unitarios (pnpm test); ver README, «Desarrollo sin Docker».',
          { cause: error },
        );
      }
      throw error;
    });

  const url = (role: TestRole) =>
    `postgres://${role}:${TEST_PASSWORDS[role]}@${container.getHost()}:${container.getPort()}/${container.getDatabase()}`;

  return testDatabase(container, url);
}
