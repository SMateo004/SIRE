import 'reflect-metadata';
import { Body, Controller, Inject, Module, Post } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  appUser,
  createDatabase,
  type Database,
  type DatabaseConnection,
  userMfa,
  userPin,
} from '@sisrep/db';
import { startTestDatabase, type TestDatabase } from '@sisrep/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp, createAdapter } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { setDiagFile, snapshotSockets, tagPool, writeSnapshot } from '../../testing/diag-57p01.js';

setDiagFile('audit');
import type { AppConfig } from '../config/index.js';
import { DATABASE } from '../database/index.js';
import { Public } from '../http/index.js';
import { createLogger, PinoNestLogger } from '../logging/index.js';
import { testAppConfig } from '../../testing/app-config.js';
import { AuditService } from './audit.service.js';
import { type AuditContext, recordAuditEvent } from './record.js';

// Controlador de prueba: una mutación que audita con el contexto de la petición.
// Sin token: el contexto de auditoría se prueba aquí; la autenticación, en modules/auth.
@Public()
@Controller('test-audit')
class AuditProbeController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  @Post()
  async create(@Body() body: { organizationId: string }) {
    await this.db.transaction((tx) =>
      this.audit.record(
        tx,
        { action: 'setting.changed', entityType: 'organization_setting', entityId: 'probe' },
        { organizationId: body.organizationId },
      ),
    );
    return { ok: true };
  }
}

@Module({ controllers: [AuditProbeController] })
class AuditProbeModule {}

describe('auditoría contra PostgreSQL real (ADR-021)', () => {
  let tdb: TestDatabase;
  let conn: DatabaseConnection;
  let orgId: string;
  let context: AuditContext;

  const auditRows = async () =>
    (
      await conn.pool.query<{ action: string; category: string; event: string }>(
        'select action, category, row_to_json(audit_event)::text as event from audit_event order by occurred_at',
      )
    ).rows;

  beforeAll(async () => {
    tdb = await startTestDatabase();
    await tdb.migrate();
    conn = createDatabase(tdb.url('app_rw'));
    tagPool(conn.pool, 'test');
  });

  afterAll(async () => {
    await conn?.pool.end();
    const snap = snapshotSockets();
    await tdb?.container.stop();
    writeSnapshot(snap);
  });

  beforeEach(async () => {
    await tdb.reset();
    const { rows } = await conn.pool.query<{ id: string }>(
      "insert into organization (name) values ('Repuestos SC') returning id",
    );
    orgId = rows[0]!.id;
    context = {
      organizationId: orgId,
      actorUserId: null,
      requestId: 'r1',
      ip: null,
      userAgent: null,
    };
  });

  it('si la mutación hace rollback, el evento tampoco queda', async () => {
    await expect(
      conn.db.transaction(async (tx) => {
        await recordAuditEvent(
          tx,
          { action: 'user.created', entityType: 'app_user', entityId: 'x' },
          context,
        );
        throw new Error('falla después de auditar');
      }),
    ).rejects.toThrow(/falla/);
    expect(await auditRows()).toEqual([]);
  });

  it('con commit queda exactamente un evento, con la categoría del catálogo', async () => {
    await conn.db.transaction((tx) =>
      recordAuditEvent(
        tx,
        { action: 'auth.locked', entityType: 'app_user', entityId: 'x', reason: '10 fallos' },
        context,
      ),
    );
    const rows = await auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'auth.locked', category: 'security' });
  });

  it('las filas reales de app_user, user_pin y user_mfa nunca llevan sus secretos a la auditoría', async () => {
    const secrets = {
      passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA',
      pinHash: '$argon2id$v=19$m=19456,t=2,p=1$cGlu$cGluaGFzaA',
      totp: Buffer.from('totp-secret-encrypted-bytes'),
    };
    const [user] = await conn.db
      .insert(appUser)
      .values({
        organizationId: orgId,
        username: 'vendedor1',
        fullName: 'Vendedor',
        passwordHash: secrets.passwordHash,
      })
      .returning();
    await conn.db.insert(userPin).values({ userId: user!.id, pinHash: secrets.pinHash });
    await conn.db.insert(userMfa).values({ userId: user!.id, totpSecretEncrypted: secrets.totp });

    const [pin] = await conn.db.select().from(userPin).where(eq(userPin.userId, user!.id));
    const [mfa] = await conn.db.select().from(userMfa).where(eq(userMfa.userId, user!.id));
    await conn.db.transaction(async (tx) => {
      await recordAuditEvent(
        tx,
        { action: 'user.updated', entityType: 'app_user', entityId: user!.id, after: user! },
        context,
      );
      await recordAuditEvent(
        tx,
        { action: 'pin.set', entityType: 'user_pin', entityId: user!.id, after: pin! },
        context,
      );
      await recordAuditEvent(
        tx,
        { action: 'mfa.enrolled', entityType: 'user_mfa', entityId: user!.id, after: mfa! },
        context,
      );
    });

    const events = (await auditRows()).map((r) => r.event).join('\n');
    expect(events).not.toContain(secrets.passwordHash);
    expect(events).not.toContain(secrets.pinHash);
    expect(events).not.toContain(secrets.totp.toString('hex'));
    expect(events).not.toContain(secrets.totp.toString('base64'));
    expect(events).not.toMatch(/passwordHash|pinHash|totpSecret|argon2/);
  });

  describe('dentro de una petición HTTP', () => {
    let app: NestFastifyApplication;

    beforeAll(async () => {
      const config: AppConfig = testAppConfig({ databaseUrl: tdb.url('app_rw') });
      const logger = createLogger(config);
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule.forRoot(config, logger), AuditProbeModule],
      }).compile();
      app = await configureApp(
        moduleRef.createNestApplication<NestFastifyApplication>(createAdapter(logger), {
          logger: new PinoNestLogger(logger),
        }),
        logger,
      );
      await app.getHttpAdapter().getInstance().ready();
    });

    afterAll(async () => {
      await app?.close();
    });

    it('el evento lleva el request_id, la IP y el user-agent de la petición', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/test-audit',
        headers: { 'x-request-id': 'req-audit-1', 'user-agent': 'mostrador/1.0' },
        payload: { organizationId: orgId },
      });
      expect(res.statusCode).toBe(201);
      const { rows } = await conn.pool.query(
        'select request_id, host(ip) as ip, user_agent, actor_user_id, category from audit_event',
      );
      expect(rows).toEqual([
        {
          request_id: 'req-audit-1',
          ip: '127.0.0.1',
          user_agent: 'mostrador/1.0',
          actor_user_id: null,
          category: 'domain',
        },
      ]);
    });
  });
});
