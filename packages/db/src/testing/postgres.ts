import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { resetDatabase, runMigrations } from '../migrate.js';

// PostgreSQL real con el mismo script de roles que docker-compose (infra/postgres/init).
const initScript = fileURLToPath(
  new URL('../../../../infra/postgres/init/10-roles.sh', import.meta.url),
);

export const TEST_PASSWORDS = { app_owner: 'test_owner', app_rw: 'test_rw' } as const;
export type TestRole = keyof typeof TEST_PASSWORDS;

export interface TestDatabase {
  container: StartedPostgreSqlContainer;
  url(role: TestRole): string;
  connect(role: TestRole): Promise<pg.Client>;
  // Aplican las migraciones reales como app_owner, igual que `pnpm db:migrate` / `db:reset`.
  migrate(): Promise<void>;
  reset(): Promise<void>;
}

export async function startTestDatabase(): Promise<TestDatabase> {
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
