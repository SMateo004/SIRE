import {
  appUser,
  branch,
  marginPolicy,
  organization,
  permission,
  role,
  rolePermission,
  type Transaction,
  userRoleAssignment,
} from '@sisrep/db';
import { ADMIN_ROLE_KEY, DEFAULT_BUSINESS_TYPE, PROVISIONAL_ROLES } from '@sisrep/shared';
import { and, eq, sql } from 'drizzle-orm';

// El único camino para dar de alta una tienda (ADR-039): lo usan la API de plataforma y create-admin.
// Todo en la transacción de quien llama, que además la audita.

// [SUPUESTO] Margen mínimo global con el que nace una tienda: sin una política global no se puede
// vender (MARGIN_POLICY_MISSING). El admin de la tienda lo cambia en Configuración.
export const DEFAULT_GLOBAL_MIN_MARGIN = '0.2000';
export const CENTRAL_BRANCH_CODE = 'CEN';
export const DEFAULT_CENTRAL_BRANCH_NAME = 'Almacén central';

export class SlugTakenError extends Error {
  override readonly name = 'SlugTakenError';
  constructor(readonly slug: string) {
    super(`El código de tienda "${slug}" ya está en uso.`);
  }
}

export interface NewAdmin {
  username: string;
  fullName: string;
  passwordHash: string;
  temporaryPasswordHours: number;
}

export interface NewOrganization {
  name: string;
  /** Sin él, se deriva del nombre. */
  slug?: string | undefined;
  businessType?: string | undefined;
  centralBranchName?: string | undefined;
}

export function slugFromName(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug.length >= 2 ? slug : 'tienda';
}

export async function slugTaken(tx: Transaction, slug: string): Promise<boolean> {
  // Turno por código: dos altas simultáneas con el mismo no llegan las dos al insert.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`slug:${slug}`}))`);
  const [taken] = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.slug, slug));
  return taken !== undefined;
}

// La organización con lo mínimo para operar: roles, sucursal central y margen mínimo global. El
// administrador se agrega con createAdminUser.
export async function insertOrganization(
  tx: Transaction,
  input: NewOrganization,
): Promise<{ id: string; slug: string; name: string }> {
  const slug = input.slug ?? slugFromName(input.name);
  if (await slugTaken(tx, slug)) throw new SlugTakenError(slug);
  const [created] = await tx
    .insert(organization)
    .values({ name: input.name, slug, businessType: input.businessType ?? DEFAULT_BUSINESS_TYPE })
    .returning({ id: organization.id });
  const organizationId = created!.id;

  // Las organizaciones anteriores los recibieron con la migración 0012.
  for (const { permissions, ...provisionalRole } of PROVISIONAL_ROLES) {
    const [seeded] = await tx
      .insert(role)
      .values({ ...provisionalRole, organizationId, provisional: true })
      .returning({ id: role.id });
    await tx
      .insert(rolePermission)
      .values(permissions.map((permissionKey) => ({ roleId: seeded!.id, permissionKey })));
  }
  await ensureCentralBranch(tx, organizationId, input.centralBranchName);
  await tx
    .insert(marginPolicy)
    .values({ organizationId, level: 'GLOBAL', minMargin: DEFAULT_GLOBAL_MIN_MARGIN });
  await ensureAdminRole(tx, organizationId);
  return { id: organizationId, slug, name: input.name };
}

// D-03: hay almacén central.
export async function ensureCentralBranch(
  tx: Transaction,
  organizationId: string,
  name = DEFAULT_CENTRAL_BRANCH_NAME,
): Promise<void> {
  const [central] = await tx
    .select({ id: branch.id })
    .from(branch)
    .where(and(eq(branch.organizationId, organizationId), eq(branch.isCentral, true)));
  if (!central) {
    await tx
      .insert(branch)
      .values({ organizationId, code: CENTRAL_BRANCH_CODE, name, isCentral: true });
  }
}

// El administrador es el rol con system_key ADMIN (ADR-006 §2), con filas explícitas de todo el
// catálogo (§3, lo siembra la migración 0003).
export async function ensureAdminRole(tx: Transaction, organizationId: string): Promise<string> {
  let [found] = await tx
    .select({ id: role.id })
    .from(role)
    .where(and(eq(role.organizationId, organizationId), eq(role.systemKey, ADMIN_ROLE_KEY)));
  if (!found) {
    [found] = await tx
      .insert(role)
      .values({
        organizationId,
        name: 'Admin',
        description: 'Administrador: rol del sistema.',
        scope: 'ORGANIZATION',
        systemKey: ADMIN_ROLE_KEY,
      })
      .returning({ id: role.id });
  }
  const roleId = found!.id;
  await tx
    .insert(rolePermission)
    .select(
      tx
        .select({
          roleId: sql<string>`${roleId}::uuid`.as('role_id'),
          permissionKey: permission.key,
        })
        .from(permission),
    )
    .onConflictDoNothing();
  return roleId;
}

// Contraseña temporal con vencimiento (ADR-024 §3). ADMIN es de organización: una sola asignación sin
// sucursal, que vale también para las futuras.
export async function createAdminUser(
  tx: Transaction,
  organizationId: string,
  admin: NewAdmin,
): Promise<{ id: string; expiresAt: Date }> {
  const roleId = await ensureAdminRole(tx, organizationId);
  const [user] = await tx
    .insert(appUser)
    .values({
      organizationId,
      username: admin.username,
      fullName: admin.fullName,
      passwordHash: admin.passwordHash,
      status: 'PENDING_PASSWORD_CHANGE',
      passwordExpiresAt: sql`now() + make_interval(hours => ${admin.temporaryPasswordHours})`,
    })
    .returning({ id: appUser.id, expiresAt: appUser.passwordExpiresAt });
  await tx.insert(userRoleAssignment).values({ userId: user!.id, roleId, branchId: null });
  return { id: user!.id, expiresAt: user!.expiresAt! };
}
