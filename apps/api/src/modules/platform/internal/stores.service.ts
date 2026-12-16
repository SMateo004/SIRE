import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  appUser,
  authSession,
  branch,
  type Database,
  organization,
  platformAdmin,
  platformAuditEvent,
  stockMovement,
  transfer,
  type Transaction,
} from '@sisrep/db';
import {
  type BranchView,
  type createBranchBody,
  type CreateStoreBody,
  type platformAuditQuery,
  type StoreView,
  type updateBranchBody,
  type updateStoreBody,
} from '@sisrep/shared';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import type { z } from 'zod';
import { AuditService } from '../../../infra/audit/index.js';
import { generateTemporaryPassword, PasswordHasher } from '../../../infra/crypto/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { DEFAULT_AUTH_POLICY, SessionService } from '../../auth/index.js';
import {
  createAdminUser,
  ensureAdminRole,
  insertOrganization,
  SlugTakenError,
  slugTaken,
} from './create-organization.js';

// El usuario de soporte de cada tienda (ADR-039). El "@" no entra en la regla de nombres de usuario:
// la tienda no puede crear uno igual.
export const SUPPORT_USERNAME = 'soporte@plataforma';
const SUPPORT_FULL_NAME = 'Soporte de la plataforma';

const conflict = (code: string, message: string) =>
  new PublicHttpError(HttpStatus.CONFLICT, code, message);
const slugConflict = (slug: string) =>
  conflict('SLUG_TAKEN', `El código de tienda "${slug}" ya está en uso.`);

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

// Gestión de tiendas, sucursales y soporte por el admin de plataforma (ADR-039). Cada cambio se
// audita en la tienda (y de ahí se copia a la auditoría de plataforma).
@Injectable()
export class StoresService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<{ items: StoreView[] }> {
    return { items: await this.views(null) };
  }

  async require(storeId: string): Promise<StoreView> {
    const [view] = await this.views(storeId);
    if (!view) throw new NotFoundException();
    return view;
  }

  async create(body: CreateStoreBody) {
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.hasher.hash(temporaryPassword);
    const created = await this.db.transaction(async (tx) => {
      const org = await insertOrganization(tx, body).catch((error: unknown) => {
        if (error instanceof SlugTakenError) throw slugConflict(error.slug);
        throw error;
      });
      const admin = await createAdminUser(tx, org.id, {
        username: body.admin.username,
        fullName: body.admin.fullName,
        passwordHash,
        temporaryPasswordHours: DEFAULT_AUTH_POLICY.temporaryPasswordHours,
      });
      const target = { organizationId: org.id };
      await this.audit.record(
        tx,
        {
          action: 'organization.created',
          entityType: 'organization',
          entityId: org.id,
          after: {
            name: org.name,
            slug: org.slug,
            status: 'ACTIVE',
            businessType: body.businessType ?? 'AUTOPARTS',
          },
        },
        target,
      );
      await this.audit.record(
        tx,
        {
          action: 'user.admin_created',
          entityType: 'app_user',
          entityId: admin.id,
          after: {
            username: body.admin.username,
            fullName: body.admin.fullName,
            status: 'PENDING_PASSWORD_CHANGE',
            roles: [{ name: 'Admin', scope: 'ORGANIZATION' }],
          },
          reason: 'Alta de la tienda desde la plataforma',
        },
        target,
      );
      return { organizationId: org.id, admin };
    });
    return {
      store: await this.require(created.organizationId),
      admin: { id: created.admin.id, username: body.admin.username },
      temporaryPassword,
      expiresAt: created.admin.expiresAt.toISOString(),
    };
  }

  async update(storeId: string, body: z.infer<typeof updateStoreBody>): Promise<StoreView> {
    await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, storeId);
      if (body.slug !== undefined && body.slug !== current.slug) {
        if (await slugTaken(tx, body.slug)) throw slugConflict(body.slug);
      }
      const next = {
        name: body.name ?? current.name,
        slug: body.slug ?? current.slug,
        businessType: body.businessType ?? current.businessType,
      };
      await tx.update(organization).set(next).where(eq(organization.id, storeId));
      await this.audit.record(
        tx,
        {
          action: 'organization.updated',
          entityType: 'organization',
          entityId: storeId,
          before: {
            name: current.name,
            slug: current.slug,
            businessType: current.businessType,
          },
          after: next,
        },
        { organizationId: storeId },
      );
    });
    return this.require(storeId);
  }

  async setStatus(storeId: string, status: 'ACTIVE' | 'SUSPENDED', reason: string) {
    await this.db.transaction(async (tx) => {
      const current = await this.lock(tx, storeId);
      if (current.status === status) {
        throw conflict(
          'ORGANIZATION_STATUS_UNCHANGED',
          status === 'ACTIVE' ? 'La tienda ya está activa.' : 'La tienda ya está suspendida.',
        );
      }
      await tx.update(organization).set({ status }).where(eq(organization.id, storeId));
      if (status === 'SUSPENDED') {
        await tx
          .update(authSession)
          .set({ revokedAt: sql`now()`, revokedReason: 'ORGANIZATION_SUSPENDED' })
          .where(
            and(
              isNull(authSession.revokedAt),
              inArray(
                authSession.userId,
                tx
                  .select({ id: appUser.id })
                  .from(appUser)
                  .where(eq(appUser.organizationId, storeId)),
              ),
            ),
          );
      }
      await this.audit.record(
        tx,
        {
          action: status === 'SUSPENDED' ? 'organization.suspended' : 'organization.reactivated',
          entityType: 'organization',
          entityId: storeId,
          before: { status: current.status },
          after: { status },
          reason,
        },
        { organizationId: storeId },
      );
    });
    return this.require(storeId);
  }

  // --- sucursales -------------------------------------------------------------------------------

  async branches(storeId: string): Promise<{ items: BranchView[] }> {
    await this.require(storeId);
    return { items: await this.branchViews(storeId, null) };
  }

  async createBranch(storeId: string, body: z.infer<typeof createBranchBody>) {
    const id = await this.db.transaction(async (tx) => {
      await this.lock(tx, storeId);
      await this.assertCodeFree(tx, storeId, body.code, null);
      const [created] = await tx
        .insert(branch)
        .values({ organizationId: storeId, code: body.code, name: body.name })
        .returning({ id: branch.id });
      await this.audit.record(
        tx,
        {
          action: 'branch.created',
          entityType: 'branch',
          entityId: created!.id,
          after: { branchCode: body.code, name: body.name, active: true },
        },
        { organizationId: storeId, branchId: created!.id },
      );
      return created!.id;
    });
    return (await this.branchViews(storeId, id))[0]!;
  }

  async updateBranch(storeId: string, branchId: string, body: z.infer<typeof updateBranchBody>) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx, storeId);
      const current = await this.branchOf(tx, storeId, branchId);
      if (body.code !== undefined) await this.assertCodeFree(tx, storeId, body.code, branchId);
      const next = { code: body.code ?? current.code, name: body.name ?? current.name };
      await tx.update(branch).set(next).where(eq(branch.id, branchId));
      await this.audit.record(
        tx,
        {
          action: 'branch.updated',
          entityType: 'branch',
          entityId: branchId,
          before: { branchCode: current.code, name: current.name },
          after: { branchCode: next.code, name: next.name },
        },
        { organizationId: storeId, branchId },
      );
    });
    return (await this.branchViews(storeId, branchId))[0]!;
  }

  async setBranchActive(storeId: string, branchId: string, active: boolean, reason: string) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx, storeId);
      const current = await this.branchOf(tx, storeId, branchId);
      if (current.active === active) {
        throw conflict(
          'BRANCH_STATUS_UNCHANGED',
          active ? 'La sucursal ya está activa.' : 'La sucursal ya está desactivada.',
        );
      }
      if (!active) await this.assertCanDeactivate(tx, storeId, current);
      await tx.update(branch).set({ active }).where(eq(branch.id, branchId));
      if (!active) {
        await tx
          .update(authSession)
          .set({ activeBranchId: null })
          .where(eq(authSession.activeBranchId, branchId));
      }
      await this.audit.record(
        tx,
        {
          action: active ? 'branch.reactivated' : 'branch.deactivated',
          entityType: 'branch',
          entityId: branchId,
          before: { active: current.active },
          after: { active },
          reason,
        },
        { organizationId: storeId, branchId },
      );
    });
    return (await this.branchViews(storeId, branchId))[0]!;
  }

  // --- soporte ----------------------------------------------------------------------------------

  async support(storeId: string, platformAdminId: string, reason: string, meta: RequestMeta) {
    // Una contraseña que nadie conoce: este usuario no entra por el login.
    const passwordHash = await this.hasher.hash(randomBytes(48).toString('base64url'));
    const tokens = await this.db.transaction(async (tx) => {
      const store = await this.lock(tx, storeId);
      if (store.status !== 'ACTIVE') {
        throw conflict(
          'ORGANIZATION_SUSPENDED',
          'La tienda está suspendida: reactívala para entrar como soporte.',
        );
      }
      const userId = await this.supportUser(tx, storeId, passwordHash);
      const [central] = await tx
        .select({ id: branch.id })
        .from(branch)
        .where(and(eq(branch.organizationId, storeId), eq(branch.active, true)))
        .orderBy(desc(branch.isCentral), asc(branch.name))
        .limit(1);
      const issued = await this.sessions.createSupport(
        tx,
        {
          id: userId,
          organizationId: storeId,
          username: SUPPORT_USERNAME,
          status: 'ACTIVE',
          permVersion: await this.permVersionOf(tx, userId),
          isAdmin: true,
          mfaConfirmed: false,
          isSupport: true,
          organizationStatus: 'ACTIVE',
          organizationSlug: store.slug,
        },
        central?.id ?? null,
        { platformAdminId, reason },
        meta,
      );
      await this.audit.record(
        tx,
        {
          action: 'support.session_started',
          entityType: 'auth_session',
          entityId: issued.sessionId,
          reason,
        },
        { organizationId: storeId, actorUserId: userId },
      );
      return { ...issued, store: { id: store.id, name: store.name, slug: store.slug } };
    });
    return {
      accessToken: tokens.accessToken,
      tokenType: 'Bearer' as const,
      expiresIn: tokens.expiresIn,
      scope: 'full' as const,
      kind: 'store' as const,
      store: tokens.store,
    };
  }

  private async supportUser(
    tx: Transaction,
    storeId: string,
    passwordHash: string,
  ): Promise<string> {
    const roleId = await ensureAdminRole(tx, storeId);
    let [user] = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(and(eq(appUser.organizationId, storeId), eq(appUser.isSupport, true)));
    if (!user) {
      [user] = await tx
        .insert(appUser)
        .values({
          organizationId: storeId,
          username: SUPPORT_USERNAME,
          fullName: SUPPORT_FULL_NAME,
          passwordHash,
          status: 'ACTIVE',
          isSupport: true,
        })
        .returning({ id: appUser.id });
    }
    await tx.execute(
      sql`insert into user_role_assignment (user_id, role_id, branch_id)
        select ${user!.id}::uuid, ${roleId}::uuid, null
        where not exists (select 1 from user_role_assignment
          where user_id = ${user!.id} and role_id = ${roleId})`,
    );
    return user!.id;
  }

  private async permVersionOf(tx: Transaction, userId: string): Promise<number> {
    const [row] = await tx
      .select({ permVersion: appUser.permVersion })
      .from(appUser)
      .where(eq(appUser.id, userId));
    return row!.permVersion;
  }

  // --- auditoría de plataforma ------------------------------------------------------------------

  async auditLog(query: z.infer<typeof platformAuditQuery>) {
    const rows = await this.db
      .select({
        id: platformAuditEvent.id,
        occurredAt: platformAuditEvent.occurredAt,
        action: platformAuditEvent.action,
        entityType: platformAuditEvent.entityType,
        entityId: platformAuditEvent.entityId,
        reason: platformAuditEvent.reason,
        details: platformAuditEvent.details,
        adminId: platformAdmin.id,
        adminUsername: platformAdmin.username,
        storeId: organization.id,
        storeName: organization.name,
        storeSlug: organization.slug,
      })
      .from(platformAuditEvent)
      .leftJoin(platformAdmin, eq(platformAdmin.id, platformAuditEvent.platformAdminId))
      .leftJoin(organization, eq(organization.id, platformAuditEvent.organizationId))
      .where(
        and(
          query.organizationId
            ? eq(platformAuditEvent.organizationId, query.organizationId)
            : undefined,
          // Con la marca de tiempo completa de la base: la de JavaScript corta los microsegundos.
          query.cursor
            ? sql`(${platformAuditEvent.occurredAt}, ${platformAuditEvent.id}) < (
                select occurred_at, id from platform_audit_event where id = ${query.cursor})`
            : undefined,
        ),
      )
      .orderBy(desc(platformAuditEvent.occurredAt), desc(platformAuditEvent.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    return {
      items: page.map((r) => ({
        id: r.id,
        occurredAt: r.occurredAt.toISOString(),
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        reason: r.reason,
        details: r.details as Record<string, unknown> | null,
        admin: r.adminId ? { id: r.adminId, username: r.adminUsername! } : null,
        store: r.storeId ? { id: r.storeId, name: r.storeName!, slug: r.storeSlug! } : null,
      })),
      nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
    };
  }

  // --- internos ---------------------------------------------------------------------------------

  // Cerrojo de la tienda: dos cambios a la vez se turnan.
  private async lock(tx: Transaction, storeId: string) {
    const [row] = await tx
      .select({
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        status: organization.status,
        businessType: organization.businessType,
      })
      .from(organization)
      .where(eq(organization.id, storeId))
      .for('no key update');
    if (!row) throw new NotFoundException();
    return row;
  }

  private async views(storeId: string | null): Promise<StoreView[]> {
    const rows = await this.db
      .select({
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        status: organization.status,
        businessType: organization.businessType,
        createdAt: organization.createdAt,
        branchCount: sql<number>`(select count(*)::int from branch b
          where b.organization_id = "organization"."id" and b.active)`,
        userCount: sql<number>`(select count(*)::int from app_user u
          where u.organization_id = "organization"."id" and u.status <> 'DISABLED'
            and not u.is_support)`,
      })
      .from(organization)
      .where(storeId ? eq(organization.id, storeId) : undefined)
      .orderBy(asc(organization.name), asc(organization.id));
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  private branchViews(storeId: string, branchId: string | null): Promise<BranchView[]> {
    return this.db
      .select({
        id: branch.id,
        code: branch.code,
        name: branch.name,
        isCentral: branch.isCentral,
        active: branch.active,
      })
      .from(branch)
      .where(
        and(eq(branch.organizationId, storeId), branchId ? eq(branch.id, branchId) : undefined),
      )
      .orderBy(desc(branch.isCentral), asc(branch.name));
  }

  private async branchOf(tx: Transaction, storeId: string, branchId: string) {
    const [row] = await tx
      .select()
      .from(branch)
      .where(and(eq(branch.organizationId, storeId), eq(branch.id, branchId)))
      .for('update');
    if (!row) throw new NotFoundException();
    return row;
  }

  private async assertCodeFree(
    tx: Transaction,
    storeId: string,
    code: string,
    exceptId: string | null,
  ): Promise<void> {
    const [taken] = await tx
      .select({ id: branch.id })
      .from(branch)
      .where(
        and(
          eq(branch.organizationId, storeId),
          sql`lower(${branch.code}) = lower(${code})`,
          exceptId ? ne(branch.id, exceptId) : undefined,
        ),
      );
    if (taken) throw conflict('BRANCH_CODE_TAKEN', `Ya hay una sucursal con el código "${code}".`);
  }

  // Solo si no queda nada colgando: ni la central, ni stock, ni transferencias sin terminar.
  private async assertCanDeactivate(
    tx: Transaction,
    storeId: string,
    target: { id: string; isCentral: boolean },
  ): Promise<void> {
    if (target.isCentral) {
      throw conflict('CENTRAL_BRANCH', 'El almacén central no se desactiva.');
    }
    // El stock es la suma de los movimientos, no el saldo cacheado.
    const withStock = await tx
      .select({ productId: stockMovement.productId })
      .from(stockMovement)
      .where(and(eq(stockMovement.organizationId, storeId), eq(stockMovement.branchId, target.id)))
      .groupBy(stockMovement.productId, stockMovement.locationId)
      .having(sql`sum(${stockMovement.quantity}) <> 0`)
      .limit(1);
    if (withStock.length > 0) {
      throw conflict(
        'BRANCH_HAS_STOCK',
        'La sucursal todavía tiene stock: transfiérelo o ajústalo antes de desactivarla.',
      );
    }
    const [open] = await tx
      .select({ id: transfer.id })
      .from(transfer)
      .where(
        and(
          eq(transfer.organizationId, storeId),
          or(eq(transfer.originBranchId, target.id), eq(transfer.destinationBranchId, target.id)),
          inArray(transfer.status, ['REQUESTED', 'SENT']),
        ),
      )
      .limit(1);
    if (open) {
      throw conflict('BRANCH_HAS_OPEN_TRANSFERS', 'La sucursal tiene transferencias sin terminar.');
    }
  }
}
