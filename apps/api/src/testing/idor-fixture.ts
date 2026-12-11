import 'reflect-metadata';
import { Controller, Get, Module, Param, Req } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { createDatabase, type DatabaseConnection } from '@sisrep/db';
import { PROVISIONAL_COMPANION_ROLES } from '@sisrep/shared';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import type { FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import type { DestinationStream } from 'pino';
import { afterAll, beforeAll, expect } from 'vitest';
import { configureApp, createAdapter } from '../app.js';
import { AppModule } from '../app.module.js';
import { DEV_SEED, seedDev } from '../cli/seed-dev.js';
import { PasswordHasher } from '../infra/crypto/index.js';
import { RequirePermission } from '../infra/http/index.js';
import { createLogger, PinoNestLogger } from '../infra/logging/index.js';
import { PermissionService } from '../modules/access/index.js';
import { testAppConfig } from './app-config.js';
import { enrollMfa } from './mfa-client.js';

// B6-15: datos con una segunda organización y un controlador que solo existe en los tests
// (src/testing queda fuera del build, y route-table.test.ts falla si una ruta así apareciera).

export const PROBE_BASE = '/api/v1/solo-test-stock';
const ORG_SLUG = DEV_SEED.organization.slug;
const orgId = DEV_SEED.organization.id;
const [adminRole, sellerRole] = DEV_SEED.roles;
export const [, SC1, SC2] = DEV_SEED.branches;
export const SELLER_ROLE_ID = sellerRole.id;
const ORG_ID = DEV_SEED.organization.id;
const SELLER_COMPANIONS = (PROVISIONAL_COMPANION_ROLES[sellerRole.name] ?? []).map((name) =>
  name.toLowerCase(),
);

@Controller('solo-test-stock')
class StockProbeController {
  constructor(private readonly permissions: PermissionService) {}

  @Get('organizacion/producto')
  @RequirePermission('producto.ver')
  organizationPermission() {
    return { ok: true };
  }

  // La sucursal del recurso se conoce al cargarlo: el handler llama a requireInBranch.
  @Get('recurso/:branchId')
  @RequirePermission('stock.ver')
  async loaded(@Param('branchId') branchId: string, @Req() request: FastifyRequest) {
    await this.permissions.requireInBranch(request.auth!, 'stock.ver', branchId);
    return { branchId };
  }

  @Get(':branchId')
  @RequirePermission('stock.ver', { branchParam: 'branchId' })
  byPath(@Param('branchId') branchId: string) {
    return { branchId };
  }
}
@Module({ controllers: [StockProbeController] })
class StockProbeModule {}

export type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

// Registra beforeAll/afterAll en el describe que la llama.
// `configure` permite reemplazar proveedores del módulo de prueba antes de compilarlo (por ejemplo, la
// fuente de precios de ventas mientras F13 no exista). Sin él, la aplicación queda tal cual.
export function useIdorFixture(
  configure: (builder: TestingModuleBuilder) => TestingModuleBuilder = (builder) => builder,
  // Para comprobar qué llega a los logs: el logger escribe aquí, al nivel más detallado.
  options: { logTo?: DestinationStream } = {},
) {
  // Contraseña de prueba: se genera en cada corrida, no queda escrita en el repo.
  const password = `prueba-${randomBytes(12).toString('base64url')}`;
  const hasher = new PasswordHasher();
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  let ipSeq = 0;
  let userSeq = 0;
  const nextIp = () => `10.60.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

  const f = {
    app: undefined as unknown as NestFastifyApplication,
    password,
    otherOrgId: '',
    otherBranchId: '',
    otherUserId: '',
    nextIp,
    q: async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
      (await conn.pool.query(text, values)).rows as T[],
    /** Una conexión propia del pool (rol app_rw), para sostener un cerrojo mientras corre una petición. */
    connect: () => conn.pool.connect(),
    /** Como app_owner (el dueño del esquema), para cambiar la estructura en un test. */
    asOwner: async (text: string) => {
      const client = await tdb.connect('app_owner');
      try {
        await client.query(text);
      } finally {
        await client.end();
      }
    },
    request: (
      method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
      url: string,
      token: string,
      payload?: Record<string, unknown>,
    ) =>
      f.app.inject({
        method,
        url,
        remoteAddress: nextIp(),
        headers: { authorization: `Bearer ${token}` },
        ...(payload !== undefined && { payload }),
      }),
    get: (url: string, token: string) => f.request('GET', url, token),
    errorShape: (res: InjectResponse) => {
      const { code, message } = res.json<{ error: { code: string; message: string } }>().error;
      return { status: res.statusCode, code, message };
    },
    login: async (
      username: string,
      userPassword = password,
    ): Promise<{ token: string; scope: string }> => {
      const res = await f.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        remoteAddress: nextIp(),
        payload: { username, password: userPassword, organization: ORG_SLUG },
      });
      expect(res.statusCode).toBe(200);
      const { accessToken, scope } = res.json<{ accessToken: string; scope: string }>();
      return { token: accessToken, scope };
    },
    createUser: async (
      roleId: string,
      branchId: string | null,
      { status = 'ACTIVE', userPassword = password } = {},
    ) => {
      const username = `idor${++userSeq}`;
      const [user] = await f.q<{ id: string }>(
        `insert into app_user (organization_id, username, full_name, password_hash, status)
         values ($1, $2, 'Usuario de prueba', $3, $4) returning id`,
        [orgId, username, await hasher.hash(userPassword), status],
      );
      await f.q(
        'insert into user_role_assignment (user_id, role_id, branch_id) values ($1, $2, $3)',
        [user!.id, roleId, branchId],
      );
      return { id: user!.id, username };
    },
    // Como el seed: el Vendedor de SC1 más sus roles de organización (Consulta de catálogo, Clientes).
    createSeller: async () => {
      const user = await f.createUser(sellerRole.id, SC1.id);
      await f.q(
        `insert into user_role_assignment (user_id, role_id, branch_id)
         select $1, r.id, null from role r
         where r.organization_id = $2 and r.provisional and r.scope = 'ORGANIZATION'
           and lower(r.name) = any($3::text[])`,
        [user.id, ORG_ID, SELLER_COMPANIONS],
      );
      return user;
    },
    enroll: async (token: string) => enrollMfa(f.app, token, nextIp()),
    // Por el camino real (ADR-031): enrola desde la sesión en que cambió la temporal, y un ADMIN
    // recién enrolado tiene además el paso reciente. Su contraseña final es la de la fixture.
    adminToken: async (): Promise<string> => {
      const temporary = `temporal-${randomBytes(12).toString('base64url')}`;
      const admin = await f.createUser(adminRole.id, null, {
        status: 'PENDING_PASSWORD_CHANGE',
        userPassword: temporary,
      });
      const first = await f.login(admin.username, temporary);
      expect(first.scope).toBe('password_change');
      const changed = await f.request('POST', '/api/v1/auth/password', first.token, {
        currentPassword: temporary,
        newPassword: password,
      });
      expect(changed.statusCode).toBe(200);
      const { accessToken, scope } = changed.json<{ accessToken: string; scope: string }>();
      expect(scope).toBe('mfa_enroll');
      return (await f.enroll(accessToken)).token;
    },
  };

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
    await seedDev(conn.db, { nodeEnv: 'test', allow: true, password }, hasher);

    const [org] = await f.q<{ id: string }>(
      "insert into organization (name, slug) values ('Otra tienda', 'otra-tienda') returning id",
    );
    f.otherOrgId = org!.id;
    const [branch] = await f.q<{ id: string }>(
      `insert into branch (organization_id, code, name) values ($1, 'OT1', 'Otra sucursal')
       returning id`,
      [f.otherOrgId],
    );
    f.otherBranchId = branch!.id;
    const [user] = await f.q<{ id: string }>(
      `insert into app_user (organization_id, username, full_name, password_hash, status)
       values ($1, 'ajeno', 'Usuario ajeno', $2, 'ACTIVE') returning id`,
      [f.otherOrgId, await hasher.hash(password)],
    );
    f.otherUserId = user!.id;

    const config = testAppConfig({ databaseUrl: tdb.url('app_rw') });
    const logger = options.logTo
      ? createLogger({ logLevel: 'trace' }, options.logTo)
      : createLogger(config);
    const moduleRef = await configure(
      Test.createTestingModule({
        imports: [AppModule.forRoot(config, logger), StockProbeModule],
      }),
    ).compile();
    f.app = await configureApp(
      moduleRef.createNestApplication<NestFastifyApplication>(createAdapter(logger, config), {
        logger: new PinoNestLogger(logger),
      }),
      logger,
    );
    await f.app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await f.app?.close();
    await conn?.pool.end();
    await tdb?.container.stop();
  });

  return f;
}
