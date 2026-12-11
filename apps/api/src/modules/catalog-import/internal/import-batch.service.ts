import {
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  type Database,
  importApplyJob,
  importBatch,
  importBatchRow,
  importRowIssue,
  product,
  productCompatibility,
  stockMovement,
  type Transaction,
  vehicle,
} from '@sisrep/db';
import { MoneyDecimal, parseMoney, type PermissionKey } from '@sisrep/shared';
import { and, asc, desc, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { AuditService } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import { PublicHttpError } from '../../../infra/http/index.js';
import { LOGGER } from '../../../infra/logging/index.js';
import { PermissionService, type PermissionSubject } from '../../access/index.js';
import {
  CatalogSettingsService,
  ProductsService,
  translateCatalogError,
} from '../../catalog/index.js';
import { normalizeLocation, StockService } from '../../inventory/index.js';
import { PRODUCTS_SHEET } from './columns.js';
import {
  normalizeCompatibilityRow,
  validateCompatibilityRows,
  type VehicleFit,
  vehicleKey,
  vehicleLabel,
  yearRange,
} from './compatibility-rows.js';
import { ImportFileError } from './import-file-error.js';
import { normalizeProductRow, type NormalizedProductRow } from './normalize-row.js';
import { pgArrayLiteral } from './pg-array.js';
import { readImportFile } from './read-import-file.js';
import {
  normalizeImportCode,
  quantityOrZero,
  type RowIssue,
  validateProductRows,
} from './validate-rows.js';

// Importador de productos: validación en seco (IMP-12, IMP-13, IMP-15, IMP-17), resumen (IMP-20) y
// aplicación a stock inicial (IMP-21, IMP-23, IMP-24). Sin endpoints todavía: los llamará la API
// cuando se pidan. Supuestos del responsable en docs/plan-importador.md §2 y MW-15:
// - Q-1: la sucursal del lote la decide quien llama (la configuración), no una columna.
// - Q-3: una fila sin código interno con un OEM o código de proveedor que ya existe crea un producto
//   nuevo con SKU generado y queda marcada como posible duplicado.
// - Q-7: la ubicación es texto plano; una ubicación nueva se crea (como en la compra).
// - Q-8: el producto importado no lleva unidad.
// - Un código interno que ya existe en la base: la fila no crea producto ni stock (se informa).
// - Los vehículos compatibles no se importan (P-1).

export interface ImportActor {
  readonly account: PermissionSubject;
}

/** Lo que se acepta al aplicar: marcas, categorías y vehículos nuevos, por nombre. */
export interface ApplyInput {
  acceptBrands: readonly string[];
  acceptCategories: readonly string[];
  acceptVehicles?: readonly string[];
}

export interface NamedCount {
  readonly name: string;
  readonly rows: number;
}

export interface BatchView {
  id: string;
  branchId: string;
  fileName: string;
  status: 'VALIDATED' | 'WITH_ERRORS' | 'APPLIED' | 'REVERTED';
  rowCount: number;
  errorCount: number;
  warningCount: number;
  newBrands: NamedCount[];
  newCategories: NamedCount[];
  /** Ubicaciones que se crearían en la sucursal del lote: aplicar exige aceptarlas. */
  newLocations: NamedCount[];
  /** Vehículos de la hoja Compatibilidad que se crearían: aplicar exige aceptarlos (PD-14). */
  newVehicles: NamedCount[];
  issues: RowIssue[];
}

export interface BatchSummary {
  status: BatchView['status'];
  newProducts: number;
  existingProducts: number;
  units: number;
  /** Total valorizado (cantidad × costo); solo con producto.ver_costo. */
  totalCost?: string;
  newBrands: NamedCount[];
  newCategories: NamedCount[];
  newLocations: NamedCount[];
  newVehicles: NamedCount[];
  canApply: boolean;
}

export interface BatchHeader {
  id: string;
  branchId: string;
  fileName: string;
  format: string;
  status: BatchView['status'];
  rowCount: number;
  errorCount: number;
  warningCount: number;
  newBrands: NamedCount[];
  newCategories: NamedCount[];
  newLocations: NamedCount[];
  newVehicles: NamedCount[];
  acceptedLocations: string[];
  createdAt: string;
  appliedAt: string | null;
  appliedSummary: AppliedSummary | null;
  revertedAt: string | null;
  revertReason: string | null;
}

export interface BatchDetail extends BatchHeader {
  summary: BatchSummary;
}

/** Qué hace el trabajo del lote: aplicarlo (MW-20) o revertirlo (MW-21). */
export type ImportJobKind = 'APPLY' | 'REVERT';

/** Trabajo del lote en segundo plano: lo que consulta la pantalla. */
export interface ImportJobView {
  id: string;
  batchId: string;
  kind: ImportJobKind;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  /** APPLY: filas que crean producto. REVERT: movimientos de stock inicial que se anulan. */
  totalRows: number;
  processedRows: number;
  summary: AppliedSummary | RevertSummary | null;
  error: { code: string; message: string } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

function jobView(j: typeof importApplyJob.$inferSelect): ImportJobView {
  return {
    id: j.id,
    batchId: j.batchId,
    kind: j.kind,
    status: j.status,
    totalRows: j.totalRows,
    processedRows: j.processedRows,
    summary: (j.summary as AppliedSummary | RevertSummary | null) ?? null,
    error: j.errorCode ? { code: j.errorCode, message: j.errorMessage ?? '' } : null,
    createdAt: j.createdAt.toISOString(),
    startedAt: j.startedAt?.toISOString() ?? null,
    finishedAt: j.finishedAt?.toISOString() ?? null,
  };
}

/** La fila guardada: la de Productos y, si la hoja Compatibilidad la nombra, sus vehículos. */
type StoredRow = NormalizedProductRow & { readonly compatibilities?: readonly VehicleFit[] };

interface BatchRow {
  id: string;
  rowNumber: number;
  data: StoredRow;
  existingProductId: string | null;
}

/** Unicidad violada en la restricción dada (23505). */
function isUniqueViolation(error: unknown, constraint: string): boolean {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const pg = cause as { code?: string; constraint?: string };
  return pg.code === '23505' && pg.constraint === constraint;
}

/** Lo que una aplicación lee y comprueba antes de escribir (se usa también para ensayarla). */
interface ApplyPlan {
  batch: typeof importBatch.$inferSelect;
  rows: BatchRow[];
  toCreate: BatchRow[];
  brandIds: Map<string, string>;
  categoryIds: Map<string, string>;
  vehicleIds: Map<string, string>;
}

/** Corta un ensayo (aplicar o revertir): deshace su transacción y lleva cuántas filas procesaría. */
class Rehearsed extends Error {
  constructor(readonly totalRows: number) {
    super('rehearsed');
  }
}

/** Lo propio de cada tipo de trabajo: permiso, y códigos y mensajes para la pantalla. */
const JOB = {
  APPLY: {
    permission: 'importacion.ejecutar',
    busyCode: 'IMPORT_BATCH_APPLYING',
    busyMessage: 'Ese lote ya se está aplicando: espera a que termine.',
    failedCode: 'IMPORT_APPLY_FAILED',
    failedMessage: 'No se pudo aplicar el lote: no se cargó nada. Vuelve a intentarlo.',
    interruptedCode: 'IMPORT_APPLY_INTERRUPTED',
    interruptedMessage:
      'La aplicación se interrumpió (se reinició el servidor): no se cargó nada. Vuelve a aplicarlo.',
  },
  REVERT: {
    permission: 'importacion.revertir',
    busyCode: 'IMPORT_BATCH_REVERTING',
    busyMessage: 'Ese lote ya se está revirtiendo: espera a que termine.',
    failedCode: 'IMPORT_REVERT_FAILED',
    failedMessage: 'No se pudo revertir el lote: no se anuló nada. Vuelve a intentarlo.',
    interruptedCode: 'IMPORT_REVERT_INTERRUPTED',
    interruptedMessage:
      'La reversión se interrumpió (se reinició el servidor): no se anuló nada. Vuelve a revertirlo.',
  },
} as const satisfies Record<ImportJobKind, { permission: PermissionKey } & Record<string, string>>;
const ACTIVE_JOB = ['QUEUED', 'RUNNING'] as const;

/** Lo que una reversión lee y comprueba antes de anular (se usa también para ensayarla). */
interface RevertPlan {
  batch: typeof importBatch.$inferSelect;
  productIds: string[];
  movementIds: string[];
}

export interface RevertSummary {
  cancelledMovements: number;
  discontinuedProducts: number;
}

const BATCH_LIST_LIMIT = 50;

function batchHeader(b: typeof importBatch.$inferSelect): BatchHeader {
  return {
    id: b.id,
    branchId: b.branchId,
    fileName: b.fileName,
    format: b.format,
    status: b.status,
    rowCount: b.rowCount,
    errorCount: b.errorCount,
    warningCount: b.warningCount,
    newBrands: b.newBrands as NamedCount[],
    newCategories: b.newCategories as NamedCount[],
    newLocations: b.newLocations as NamedCount[],
    newVehicles: b.newVehicles as NamedCount[],
    acceptedLocations: b.acceptedLocations as string[],
    createdAt: b.createdAt.toISOString(),
    appliedAt: b.appliedAt?.toISOString() ?? null,
    appliedSummary: (b.appliedSummary as AppliedSummary | null) ?? null,
    revertedAt: b.revertedAt?.toISOString() ?? null,
    revertReason: b.revertReason,
  };
}

export interface AppliedSummary {
  createdProducts: number;
  skippedRows: number;
  units: number;
  movements: number;
}

const ROW_CHUNK = 1000;
/** Filas por bloque al aplicar el lote (IMP-17): una sentencia por tabla y bloque. */
export const IMPORT_APPLY_CHUNK = 1000;
/** Movimientos anulados entre dos avisos de progreso al revertir (MW-21). */
export const IMPORT_REVERT_CHUNK = 1000;
const IMPORT_REASON = (fileName: string) => `Inventario inicial: importación de ${fileName}`;
const lowerKey = (text: string) => text.trim().toLowerCase();
/** Nombre de un vehículo aceptado, sin distinguir mayúsculas, tildes ni espacios de más. */
const foldLabel = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Lo que miran los vehículos de una fila: sus compatibilidades. */
type BatchRowLike = { readonly compatibilities?: readonly VehicleFit[] };

const fail = (status: number, code: string, message: string) =>
  new PublicHttpError(status, code, message);

@Injectable()
export class ImportBatchService implements OnModuleDestroy {
  /** Trabajos del lote (aplicar o revertir) que corren en este proceso (MW-20, MW-21). */
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly permissions: PermissionService,
    private readonly products: ProductsService,
    private readonly catalogSettings: CatalogSettingsService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** Al apagar, espera a que terminen los trabajos en curso (cada uno es una transacción). */
  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([...this.running.values()]);
  }

  /** Lee y valida el archivo, y guarda el lote VALIDATED o WITH_ERRORS. No crea productos ni stock. */
  async dryRun(
    actor: ImportActor,
    input: { bytes: Uint8Array; fileName: string; branchId: string },
  ): Promise<BatchView> {
    const org = actor.account.organizationId;
    await this.require(actor, 'importacion.ejecutar');
    const [branchRow] = (
      await this.db.execute<{ id: string }>(
        sql`select id from branch where organization_id = ${org} and id = ${input.branchId} and active`,
      )
    ).rows;
    if (!branchRow) throw new NotFoundException();

    let file;
    try {
      file = readImportFile(input.bytes);
    } catch (error) {
      if (error instanceof ImportFileError) {
        throw fail(HttpStatus.UNPROCESSABLE_ENTITY, error.code, error.message);
      }
      throw error;
    }
    const [dup] = (
      await this.db.execute<{ id: string }>(
        sql`select id from import_batch where organization_id = ${org} and file_hash = ${file.sha256}`,
      )
    ).rows;
    if (dup) {
      throw fail(
        HttpStatus.CONFLICT,
        'IMPORT_FILE_DUPLICATE',
        'Ese archivo ya se subió: el mismo archivo no se importa dos veces.',
      );
    }

    const products = file.products.map(normalizeProductRow);
    const issues = validateProductRows(products);
    // Hoja Compatibilidad (PD-14): cada vehículo válido queda en la fila de su producto.
    const compatibility = validateCompatibilityRows(
      (file.compatibility ?? []).map(normalizeCompatibilityRow),
      products,
    );
    issues.push(...compatibility.issues);
    const rows: StoredRow[] = products.map((row) => {
      const fits = compatibility.byProductRow.get(row.rowNumber);
      return fits ? { ...row, compatibilities: fits } : row;
    });
    const matches = await this.matchExisting(this.db, org, rows);
    for (const row of rows) {
      const match = matches.get(row.rowNumber);
      if (match?.existingProductId) {
        issues.push({
          sheet: PRODUCTS_SHEET,
          rowNumber: row.rowNumber,
          field: 'internalCode',
          severity: 'WARNING',
          code: 'EXISTING_PRODUCT',
          message:
            'El producto ya existe con ese código interno: la fila no crea producto ni stock.',
        });
        if (row.compatibilities?.length) {
          issues.push({
            sheet: PRODUCTS_SHEET,
            rowNumber: row.rowNumber,
            field: 'vehicles',
            severity: 'WARNING',
            code: 'COMPATIBILITY_NOT_IMPORTED',
            message:
              'El producto ya existe: sus vehículos de la hoja Compatibilidad no se cargan en esta importación.',
          });
        }
      } else if (match?.possibleDuplicate) {
        issues.push({
          sheet: PRODUCTS_SHEET,
          rowNumber: row.rowNumber,
          field: match.possibleDuplicate,
          severity: 'WARNING',
          code: 'POSSIBLE_DUPLICATE',
          message:
            'Ya hay un producto con ese código: se crea uno nuevo con SKU generado. Revisa si es el mismo.',
        });
      }
    }
    issues.sort(
      (a, b) =>
        Number(a.sheet !== PRODUCTS_SHEET) - Number(b.sheet !== PRODUCTS_SHEET) ||
        a.rowNumber - b.rowNumber,
    );
    const toCreate = rows.filter((r) => !matches.get(r.rowNumber)?.existingProductId);
    const [newBrands, newCategories, newLocations, newVehicles] = await Promise.all([
      this.newNames(
        this.db,
        org,
        'brand',
        toCreate.map((r) => r.brand),
      ),
      this.newNames(
        this.db,
        org,
        'category',
        toCreate.map((r) => r.category),
      ),
      this.newLocations(
        this.db,
        org,
        input.branchId,
        toCreate.map((r) => r.location),
      ),
      this.newVehicles(this.db, org, toCreate),
    ]);
    const errorCount = issues.filter((i) => i.severity === 'ERROR').length;
    const warningCount = issues.length - errorCount;
    const status = errorCount > 0 ? 'WITH_ERRORS' : 'VALIDATED';

    // Por partes y sin una transacción larga (IMP-17): primero el lote (con su auditoría), después
    // filas e incidencias.
    const batchId = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(importBatch)
        .values({
          organizationId: org,
          branchId: input.branchId,
          fileName: input.fileName,
          fileHash: file.sha256,
          format: file.format,
          status,
          rowCount: rows.length,
          errorCount,
          warningCount,
          newBrands,
          newCategories,
          newLocations,
          newVehicles,
          createdByUserId: actor.account.id,
        })
        .returning({ id: importBatch.id });
      await this.audit.record(tx, {
        action: 'import.uploaded',
        entityType: 'import_batch',
        entityId: created!.id,
        branchId: input.branchId,
        after: {
          fileName: input.fileName,
          status,
          rowCount: rows.length,
          errorCount,
          warningCount,
        },
      });
      return created!.id;
    });
    for (let i = 0; i < rows.length; i += ROW_CHUNK) {
      await this.db.insert(importBatchRow).values(
        rows.slice(i, i + ROW_CHUNK).map((row) => ({
          organizationId: org,
          batchId,
          rowNumber: row.rowNumber,
          data: row,
          existingProductId: matches.get(row.rowNumber)?.existingProductId ?? null,
        })),
      );
    }
    for (let i = 0; i < issues.length; i += ROW_CHUNK) {
      await this.db
        .insert(importRowIssue)
        .values(
          issues
            .slice(i, i + ROW_CHUNK)
            .map((issue) => ({ organizationId: org, batchId, ...issue })),
        );
    }
    return {
      id: batchId,
      branchId: input.branchId,
      fileName: input.fileName,
      status,
      rowCount: rows.length,
      errorCount,
      warningCount,
      newBrands,
      newCategories,
      newLocations,
      newVehicles,
      issues,
    };
  }

  /** Resumen para confirmar (IMP-20): el total valorizado solo con producto.ver_costo. */
  async summary(actor: ImportActor, batchId: string): Promise<BatchSummary> {
    await this.require(actor, 'importacion.ejecutar');
    const batch = await this.find(this.db, actor, batchId);
    const rows = await this.rowsOf(this.db, actor.account.organizationId, batchId);
    const toCreate = rows.filter((r) => r.existingProductId === null);
    // Un lote con errores también tiene resumen: lo ilegible cuenta como 0 (cada fila ya tiene su
    // incidencia), en vez de tumbar la respuesta con 500.
    const units = toCreate.reduce((acc, r) => acc + Number(quantityOrZero(r.data.quantity)), 0);
    const value = toCreate.reduce((acc, r) => {
      const cost = r.data.unitCost ? parseMoney(r.data.unitCost) : null;
      return cost ? acc.plus(cost.mul(quantityOrZero(r.data.quantity))) : acc;
    }, new MoneyDecimal(0));
    const withCost = await this.permissions.has(actor.account, 'producto.ver_costo');
    return {
      status: batch.status,
      newProducts: toCreate.length,
      existingProducts: rows.length - toCreate.length,
      units,
      ...(withCost && { totalCost: value.toDecimalPlaces(2).toFixed(2) }),
      newBrands: batch.newBrands as NamedCount[],
      newCategories: batch.newCategories as NamedCount[],
      newLocations: batch.newLocations as NamedCount[],
      newVehicles: batch.newVehicles as NamedCount[],
      canApply: batch.status === 'VALIDATED',
    };
  }

  /** Filas por bloque al aplicar (IMP-17). Los tests la bajan para tener varios bloques. */
  applyChunkSize = IMPORT_APPLY_CHUNK;
  /** Movimientos entre avisos de progreso al revertir (MW-21). Los tests la bajan. */
  revertChunkSize = IMPORT_REVERT_CHUNK;

  /**
   * Pide aplicar el lote en segundo plano (MW-20) y responde en el acto con el trabajo. Antes ensaya
   * las comprobaciones de la aplicación en una transacción que se deshace, así lo que el lote no
   * cumple (con errores, ya aplicado, ubicaciones, marcas o categorías sin aceptar) sigue siendo un
   * 409 en la respuesta. Un solo trabajo en curso por lote: el índice único lo garantiza.
   */
  async requestApply(
    actor: ImportActor,
    batchId: string,
    input: ApplyInput,
  ): Promise<ImportJobView> {
    await this.require(actor, 'importacion.ejecutar');
    await this.find(this.db, actor, batchId);
    await this.failOrphans(actor.account.organizationId, batchId);
    const totalRows = await this.rehearse(async (tx) => {
      const plan = await this.prepareApply(tx, actor, batchId, input, { lock: false });
      return plan.toCreate.length;
    });
    return this.enqueue(actor, batchId, 'APPLY', totalRows, (jobId) =>
      this.apply(actor, batchId, input, { jobId }),
    );
  }

  /**
   * Pide revertir el lote en segundo plano (MW-21), igual que aplicarlo: ensaya las comprobaciones
   * (aplicado, sin movimientos posteriores de sus productos) para responder 409 en el acto, y si
   * pasan, encola el trabajo y responde con él.
   */
  async requestRevert(actor: ImportActor, batchId: string, reason: string): Promise<ImportJobView> {
    await this.require(actor, 'importacion.revertir');
    await this.find(this.db, actor, batchId);
    await this.failOrphans(actor.account.organizationId, batchId);
    const totalRows = await this.rehearse(async (tx) => {
      const plan = await this.prepareRevert(tx, actor, batchId, { lock: false });
      return plan.movementIds.length;
    });
    return this.enqueue(actor, batchId, 'REVERT', totalRows, (jobId) =>
      this.revert(actor, batchId, reason, { jobId }),
    );
  }

  /** Estado del último pedido de aplicación del lote; 404 si nunca se pidió. */
  applyStatus(actor: ImportActor, batchId: string): Promise<ImportJobView> {
    return this.jobStatus(actor, batchId, 'APPLY');
  }

  /** Estado del último pedido de reversión del lote; 404 si nunca se pidió. */
  revertStatus(actor: ImportActor, batchId: string): Promise<ImportJobView> {
    return this.jobStatus(actor, batchId, 'REVERT');
  }

  private async jobStatus(
    actor: ImportActor,
    batchId: string,
    kind: ImportJobKind,
  ): Promise<ImportJobView> {
    await this.require(actor, JOB[kind].permission);
    await this.find(this.db, actor, batchId);
    await this.failOrphans(actor.account.organizationId, batchId);
    const [job] = await this.db
      .select()
      .from(importApplyJob)
      .where(and(eq(importApplyJob.batchId, batchId), eq(importApplyJob.kind, kind)))
      .orderBy(desc(importApplyJob.createdAt), desc(importApplyJob.id))
      .limit(1);
    if (!job) throw new NotFoundException();
    return jobView(job);
  }

  /**
   * Corre las comprobaciones en una transacción que se deshace siempre. Lo que el lote no cumple
   * sale como su error (un 409); si pasa, devuelve cuántas filas procesaría el trabajo.
   */
  private async rehearse(prepare: (tx: Transaction) => Promise<number>): Promise<number> {
    try {
      await this.db.transaction(async (tx) => {
        throw new Rehearsed(await prepare(tx));
      });
      throw new Error('El ensayo no se deshizo');
    } catch (error) {
      if (!(error instanceof Rehearsed)) throw translateCatalogError(error);
      return error.totalRows;
    }
  }

  /** Crea el trabajo en cola y lo corre en este proceso. Un solo trabajo en curso por lote. */
  private async enqueue(
    actor: ImportActor,
    batchId: string,
    kind: ImportJobKind,
    totalRows: number,
    work: (jobId: string) => Promise<unknown>,
  ): Promise<ImportJobView> {
    let job: typeof importApplyJob.$inferSelect;
    try {
      [job] = (await this.db
        .insert(importApplyJob)
        .values({
          organizationId: actor.account.organizationId,
          batchId,
          kind,
          status: 'QUEUED',
          totalRows,
          requestedByUserId: actor.account.id,
        })
        .returning()) as [typeof importApplyJob.$inferSelect];
    } catch (error) {
      if (isUniqueViolation(error, 'import_apply_job_active_uq')) {
        throw fail(HttpStatus.CONFLICT, JOB[kind].busyCode, JOB[kind].busyMessage);
      }
      throw error;
    }
    const run = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => this.runJob(job.id, kind, batchId, work))
      .finally(() => this.running.delete(job.id));
    this.running.set(job.id, run);
    return jobView(job);
  }

  /**
   * Un trabajo en curso que no corre en este proceso quedó huérfano: el servidor se reinició y su
   * transacción se deshizo (el éxito se escribe en ella). Se da por interrumpido. Supone una sola
   * instancia de la API, como el piloto.
   */
  private async failOrphans(organizationId: string, batchId: string): Promise<void> {
    const mine = [...this.running.keys()];
    const byKind = (apply: string, revert: string) =>
      sql`case ${importApplyJob.kind} when 'REVERT' then ${revert}::text else ${apply}::text end`;
    await this.db
      .update(importApplyJob)
      .set({
        status: 'FAILED',
        errorCode: byKind(JOB.APPLY.interruptedCode, JOB.REVERT.interruptedCode),
        errorMessage: byKind(JOB.APPLY.interruptedMessage, JOB.REVERT.interruptedMessage),
        finishedAt: sql`now()`,
      })
      .where(
        and(
          eq(importApplyJob.organizationId, organizationId),
          eq(importApplyJob.batchId, batchId),
          inArray(importApplyJob.status, [...ACTIVE_JOB]),
          mine.length > 0 ? notInArray(importApplyJob.id, mine) : undefined,
        ),
      );
  }

  /** Corre el trabajo. Una falla queda en el trabajo con un mensaje propio de su tipo. */
  private async runJob(
    jobId: string,
    kind: ImportJobKind,
    batchId: string,
    work: (jobId: string) => Promise<unknown>,
  ): Promise<void> {
    try {
      await this.db
        .update(importApplyJob)
        .set({ status: 'RUNNING', startedAt: sql`now()` })
        .where(eq(importApplyJob.id, jobId));
      await work(jobId);
    } catch (error) {
      const known = error instanceof PublicHttpError;
      if (!known)
        this.logger.error({ err: error, jobId, batchId, kind }, 'Falló el trabajo del lote');
      await this.db
        .update(importApplyJob)
        .set({
          status: 'FAILED',
          errorCode: known ? error.code : JOB[kind].failedCode,
          errorMessage: known ? error.publicMessage : JOB[kind].failedMessage,
          finishedAt: sql`now()`,
        })
        .where(eq(importApplyJob.id, jobId))
        .catch((cause: unknown) =>
          this.logger.error({ err: cause, jobId }, 'No se pudo marcar el trabajo como fallido'),
        );
    }
  }

  /** Progreso del trabajo, fuera de la transacción de la aplicación para que se vea mientras corre. */
  private async reportProgress(jobId: string, processedRows: number, totalRows: number) {
    await this.db
      .update(importApplyJob)
      .set({ processedRows, totalRows })
      .where(eq(importApplyJob.id, jobId));
  }

  /**
   * Lee y comprueba lo que la aplicación necesita: el lote (bloqueado si se va a aplicar), sus filas,
   * qué filas crean producto, y las marcas y categorías (crea las aceptadas). Lo que pasó desde la
   * validación cuenta: un código interno que ahora existe se omite, y una marca o categoría creada
   * mientras tanto ya no hace falta aceptarla.
   */
  private async prepareApply(
    tx: Transaction,
    actor: ImportActor,
    batchId: string,
    input: ApplyInput,
    options: { lock: boolean },
  ): Promise<ApplyPlan> {
    const org = actor.account.organizationId;
    const batch = await this.find(tx, actor, batchId, { lock: options.lock });
    if (batch.status === 'APPLIED' || batch.status === 'REVERTED') {
      throw fail(HttpStatus.CONFLICT, 'IMPORT_BATCH_APPLIED', 'Ese lote ya se aplicó.');
    }
    if (batch.status === 'WITH_ERRORS') {
      throw fail(
        HttpStatus.CONFLICT,
        'IMPORT_BATCH_HAS_ERRORS',
        'El lote tiene errores: corrige el archivo y súbelo de nuevo.',
      );
    }
    const rows = await this.rowsOf(tx, batch.organizationId, batchId);
    if (rows.length !== batch.rowCount) {
      throw fail(
        HttpStatus.CONFLICT,
        'IMPORT_BATCH_INCOMPLETE',
        'El lote no terminó de guardarse: súbelo de nuevo.',
      );
    }
    const matches = await this.matchExisting(
      tx,
      org,
      rows.map((r) => r.data),
    );
    const toCreate = rows.filter((r) => !matches.get(r.rowNumber)?.existingProductId);
    const brandIds = await this.resolveNames(
      tx,
      actor,
      'brand',
      toCreate.map((r) => r.data.brand),
      input.acceptBrands,
    );
    const categoryIds = await this.resolveNames(
      tx,
      actor,
      'category',
      toCreate.map((r) => r.data.category),
      input.acceptCategories,
    );

    // Ubicaciones nuevas: se crean solo si se aceptaron antes (acceptLocations), y las que ya
    // existen no hace falta. No pide
    // ubicacion.gestionar: la compra también crea la ubicación al dar de alta stock [SUPUESTO MW-15].
    const missingLocations = await this.newLocations(
      tx,
      org,
      batch.branchId,
      toCreate.map((r) => r.data.location),
    );
    const acceptedLocations = new Set(batch.acceptedLocations as string[]);
    const notAcceptedLocations = missingLocations
      .map((l) => l.name)
      .filter((name) => !acceptedLocations.has(name));
    if (notAcceptedLocations.length > 0) {
      throw fail(
        HttpStatus.CONFLICT,
        'IMPORT_NEW_LOCATIONS_NOT_ACCEPTED',
        `Hay ubicaciones nuevas sin aceptar: ${notAcceptedLocations.join(', ')}.`,
      );
    }
    const vehicleIds = await this.resolveVehicles(
      tx,
      org,
      toCreate.map((r) => r.data),
      input.acceptVehicles ?? [],
    );
    return { batch, rows, toCreate, brandIds, categoryIds, vehicleIds };
  }

  /**
   * Aplica el lote en una sola transacción (IMP-21, IMP-23, IMP-24): crea marcas y categorías
   * aceptadas, productos en PRICE_PENDING con sus códigos y ubicación, y un movimiento INITIAL_STOCK
   * por fila con cantidad mayor que 0. Una falla a mitad no deja nada escrito. Dos aplicaciones del
   * mismo lote: el cerrojo del lote las ordena y la segunda recibe IMPORT_BATCH_APPLIED. Con un
   * trabajo (MW-20), informa el progreso por bloque y lo marca SUCCEEDED en esta misma transacción.
   */
  async apply(
    actor: ImportActor,
    batchId: string,
    input: ApplyInput,
    job?: { jobId: string },
  ): Promise<AppliedSummary> {
    await this.require(actor, 'importacion.ejecutar');
    const org = actor.account.organizationId;
    try {
      return await this.db.transaction(async (tx) => {
        const { batch, rows, toCreate, brandIds, categoryIds, vehicleIds } =
          await this.prepareApply(tx, actor, batchId, input, { lock: true });
        if (job) await this.reportProgress(job.jobId, 0, toCreate.length);

        // Por bloques (IMP-17), dentro de esta misma transacción: o entra el lote entero o nada. Cada
        // bloque crea sus productos, anota el producto en cada fila y da de alta el stock inicial.
        let units = 0;
        let movements = 0;
        for (let start = 0; start < toCreate.length; start += this.applyChunkSize) {
          const chunk = toCreate.slice(start, start + this.applyChunkSize);
          const ids = await this.products.createManyIn(
            tx,
            { organizationId: org, userId: actor.account.id },
            batch.branchId,
            chunk.map(({ data }) => ({
              ...(data.internalCode && { sku: data.internalCode }),
              name: data.name!,
              brandId: data.brand ? brandIds.get(lowerKey(data.brand))! : null,
              categoryId: data.category ? categoryIds.get(lowerKey(data.category))! : null,
              codes: [
                ...(data.oem ? [{ type: 'OEM' as const, code: data.oem }] : []),
                ...(data.supplierCode
                  ? [{ type: 'SUPPLIER' as const, code: data.supplierCode }]
                  : []),
              ],
              location: data.location!,
            })),
          );
          await tx.execute(sql`
            update import_batch_row r set product_id = v.product_id
            from unnest(${pgArrayLiteral(chunk.map((row) => row.id))}::uuid[],
                        ${pgArrayLiteral(ids)}::uuid[]) as v(row_id, product_id)
            where r.id = v.row_id and r.batch_id = ${batchId}`);
          // Vehículos compatibles de cada producto nuevo (PD-14): una fila por producto y vehículo.
          const fits = chunk.flatMap((row, i) =>
            (row.data.compatibilities ?? []).map((fit) => ({
              organizationId: org,
              productId: ids[i]!,
              vehicleId: vehicleIds.get(vehicleKey(fit))!,
              notes: fit.notes,
            })),
          );
          if (fits.length > 0) {
            await tx.insert(productCompatibility).values(fits).onConflictDoNothing();
          }
          const stocked = chunk
            .map((row, i) => ({ row, productId: ids[i]! }))
            .filter(({ row }) => Number(row.data.quantity) > 0);
          const recorded = await this.stock.recordInitialStock(tx, {
            organizationId: org,
            branchId: batch.branchId,
            userId: actor.account.id,
            reason: IMPORT_REASON(batch.fileName),
            referenceType: 'import_batch',
            referenceId: batchId,
            items: stocked.map(({ row, productId }) => ({
              productId,
              quantity: String(Number(row.data.quantity)),
              unitCost: row.data.unitCost!,
              location: row.data.location!,
            })),
          });
          units += Number(recorded.units);
          movements += recorded.movements;
          if (job) {
            await this.reportProgress(job.jobId, start + chunk.length, toCreate.length);
          }
        }

        const summary: AppliedSummary = {
          createdProducts: toCreate.length,
          skippedRows: rows.length - toCreate.length,
          units,
          movements,
        };
        await tx
          .update(importBatch)
          .set({
            status: 'APPLIED',
            appliedAt: sql`now()`,
            appliedByUserId: actor.account.id,
            appliedSummary: summary,
          })
          .where(eq(importBatch.id, batchId));
        // Una sola auditoría por lote, con el conteo y sin costos (docs/diseno-importador.md).
        await this.audit.record(tx, {
          action: 'import.applied',
          entityType: 'import_batch',
          entityId: batchId,
          branchId: batch.branchId,
          after: { fileName: batch.fileName, status: 'APPLIED', rowCount: rows.length, ...summary },
        });
        if (job) {
          // En la misma transacción: si el proceso muere antes del commit, el trabajo no queda
          // SUCCEEDED con el lote sin aplicar (ni al revés).
          await tx
            .update(importApplyJob)
            .set({
              status: 'SUCCEEDED',
              summary,
              processedRows: toCreate.length,
              totalRows: toCreate.length,
              finishedAt: sql`now()`,
            })
            .where(eq(importApplyJob.id, job.jobId));
        }
        return summary;
      });
    } catch (error) {
      throw translateCatalogError(error);
    }
  }

  /** Sucursal del lote cuando no se elige ninguna (Q-1): la central de la organización. */
  async centralBranch(actor: ImportActor): Promise<string> {
    const [row] = (
      await this.db.execute<{ id: string }>(sql`
        select id from branch
        where organization_id = ${actor.account.organizationId} and is_central and active`)
    ).rows;
    if (!row) {
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'IMPORT_BRANCH_REQUIRED',
        'No hay sucursal central activa: elige la sucursal del lote.',
      );
    }
    return row.id;
  }

  /** Guarda las ubicaciones nuevas aceptadas (normalizadas) para aplicar el lote después. */
  async acceptLocations(
    actor: ImportActor,
    batchId: string,
    locations: readonly string[],
  ): Promise<BatchDetail> {
    await this.require(actor, 'importacion.ejecutar');
    await this.db.transaction(async (tx) => {
      const batch = await this.find(tx, actor, batchId, { lock: true });
      if (batch.status !== 'VALIDATED') {
        throw fail(
          HttpStatus.CONFLICT,
          'IMPORT_BATCH_NOT_PENDING',
          'Solo se aceptan ubicaciones de un lote validado y sin aplicar.',
        );
      }
      const accepted = [...new Set(locations.map(normalizeLocation).filter((l) => l !== ''))].sort(
        (a, b) => a.localeCompare(b, 'es'),
      );
      await tx
        .update(importBatch)
        .set({ acceptedLocations: accepted })
        .where(eq(importBatch.id, batchId));
      await this.audit.record(tx, {
        action: 'import.locations_accepted',
        entityType: 'import_batch',
        entityId: batchId,
        branchId: batch.branchId,
        after: { acceptedLocations: accepted },
      });
    });
    return this.detail(actor, batchId);
  }

  /** El lote con su resumen (IMP-18 e IMP-20). */
  async detail(actor: ImportActor, batchId: string): Promise<BatchDetail> {
    await this.require(actor, 'importacion.ejecutar');
    const batch = await this.find(this.db, actor, batchId);
    return { ...batchHeader(batch), summary: await this.summary(actor, batchId) };
  }

  /** Lotes de la organización, los más recientes primero (historial, IMP-31). */
  async list(actor: ImportActor): Promise<BatchHeader[]> {
    await this.require(actor, 'importacion.ejecutar');
    const rows = await this.db
      .select()
      .from(importBatch)
      .where(eq(importBatch.organizationId, actor.account.organizationId))
      .orderBy(desc(importBatch.createdAt))
      .limit(BATCH_LIST_LIMIT);
    return rows.map(batchHeader);
  }

  /** Incidencias del lote por página, con filtro de severidad (IMP-18, IMP-29). */
  async issues(
    actor: ImportActor,
    batchId: string,
    page: { severity?: 'ERROR' | 'WARNING' | undefined; offset: number; limit: number },
  ): Promise<{ items: RowIssue[]; total: number }> {
    await this.require(actor, 'importacion.ejecutar');
    await this.find(this.db, actor, batchId);
    const where = and(
      eq(importRowIssue.batchId, batchId),
      page.severity ? eq(importRowIssue.severity, page.severity) : undefined,
    );
    const [items, [count]] = await Promise.all([
      this.db
        .select({
          sheet: importRowIssue.sheet,
          rowNumber: importRowIssue.rowNumber,
          field: importRowIssue.field,
          severity: importRowIssue.severity,
          code: importRowIssue.code,
          message: importRowIssue.message,
        })
        .from(importRowIssue)
        .where(where)
        .orderBy(asc(importRowIssue.rowNumber), asc(importRowIssue.id))
        .offset(page.offset)
        .limit(page.limit),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(importRowIssue)
        .where(where),
    ]);
    return { items: items as RowIssue[], total: count!.n };
  }

  /**
   * Revierte un lote aplicado (IMP-25 a IMP-27), con importacion.revertir (solo ADMIN, Q-6). No borra
   * nada: cada INITIAL_STOCK del lote se anula con su inverso (CANCELLATION) en el kardex, los
   * productos que creó el lote quedan DISCONTINUED y el lote, REVERTED. Si algún producto del lote
   * tuvo otro movimiento después, se rechaza y nombra cuáles. Las marcas, categorías y ubicaciones
   * creadas quedan: otros productos pueden usarlas. Todo en una transacción. Con un trabajo (MW-21),
   * informa el progreso cada `revertChunkSize` movimientos y lo marca SUCCEEDED en esta misma
   * transacción.
   */
  async revert(
    actor: ImportActor,
    batchId: string,
    reason: string,
    job?: { jobId: string },
  ): Promise<RevertSummary> {
    await this.require(actor, 'importacion.revertir');
    const org = actor.account.organizationId;
    return this.db.transaction(async (tx) => {
      const { batch, productIds, movementIds } = await this.prepareRevert(tx, actor, batchId, {
        lock: true,
      });
      const total = movementIds.length;
      if (job) await this.reportProgress(job.jobId, 0, total);
      for (const [i, movementId] of movementIds.entries()) {
        await this.stock.cancelMovement(
          tx,
          org,
          movementId,
          `Reversión de la importación ${batch.fileName}: ${reason}`,
          actor.account.id,
        );
        const done = i + 1;
        if (job && (done % this.revertChunkSize === 0 || done === total)) {
          await this.reportProgress(job.jobId, done, total);
        }
      }
      if (productIds.length > 0) {
        await tx
          .update(product)
          .set({ status: 'DISCONTINUED' })
          .where(
            and(
              eq(product.organizationId, org),
              sql`${product.id} = any(${pgArrayLiteral(productIds)}::uuid[])`,
            ),
          );
      }
      const summary: RevertSummary = {
        cancelledMovements: total,
        discontinuedProducts: productIds.length,
      };
      await tx
        .update(importBatch)
        .set({
          status: 'REVERTED',
          revertedAt: sql`now()`,
          revertedByUserId: actor.account.id,
          revertReason: reason,
        })
        .where(eq(importBatch.id, batchId));
      await this.audit.record(tx, {
        action: 'import.reverted',
        entityType: 'import_batch',
        entityId: batchId,
        branchId: batch.branchId,
        reason,
        after: { status: 'REVERTED', ...summary },
      });
      if (job) {
        // Como al aplicar: el éxito va en la transacción de la reversión, nunca separado de ella.
        await tx
          .update(importApplyJob)
          .set({
            status: 'SUCCEEDED',
            summary,
            processedRows: total,
            totalRows: total,
            finishedAt: sql`now()`,
          })
          .where(eq(importApplyJob.id, job.jobId));
      }
      return summary;
    });
  }

  /**
   * Lee y comprueba lo que la reversión necesita: el lote aplicado, sus productos y sus movimientos
   * de stock inicial, sin que ningún producto tenga otro movimiento. Para revertir (`lock`), toma el
   * cerrojo del lote y el de costo de cada producto en cada sucursal (el mismo que toma el kardex):
   * una venta o un ajuste concurrente queda antes o después de la reversión, nunca en el medio
   * (IMP-27). El ensayo no toma cerrojos.
   */
  private async prepareRevert(
    tx: Transaction,
    actor: ImportActor,
    batchId: string,
    options: { lock: boolean },
  ): Promise<RevertPlan> {
    const org = actor.account.organizationId;
    const batch = await this.find(tx, actor, batchId, { lock: options.lock });
    if (batch.status !== 'APPLIED') {
      throw fail(
        HttpStatus.CONFLICT,
        'IMPORT_BATCH_NOT_APPLIED',
        'Solo se revierte un lote aplicado, y una sola vez.',
      );
    }
    const created = await tx
      .select({ productId: importBatchRow.productId })
      .from(importBatchRow)
      .where(and(eq(importBatchRow.batchId, batchId), isNotNull(importBatchRow.productId)));
    const productIds = created.map((r) => r.productId!);
    if (options.lock && productIds.length > 0) {
      await tx.execute(sql`
        select 1 from product_cost
        where organization_id = ${org} and product_id = any(${pgArrayLiteral(productIds)}::uuid[])
        order by product_id, branch_id
        for update`);
      // H4: un producto sin fila de costo en alguna sucursal (el importado con cantidad 0, o
      // cualquiera en otra sucursal) no queda cubierto por el cerrojo de arriba. FOR UPDATE sobre el
      // producto choca con el FOR KEY SHARE que toma la clave foránea al insertar un movimiento: un
      // movimiento ya insertado hace esperar aquí y después lo ve la comprobación de abajo; uno que
      // llega ahora espera a que la reversión termine. Mismo orden que el kardex: costo, después
      // producto.
      await tx.execute(sql`
        select 1 from product
        where organization_id = ${org} and id = any(${pgArrayLiteral(productIds)}::uuid[])
        order by id
        for update`);
    }
    const later =
      productIds.length === 0
        ? []
        : (
            await tx.execute<{ sku: string }>(sql`
              select distinct p.sku from stock_movement m join product p on p.id = m.product_id
              where m.organization_id = ${org} and m.product_id = any(${pgArrayLiteral(productIds)}::uuid[])
                and not (m.type = 'INITIAL_STOCK' and m.reference_type = 'import_batch'
                         and m.reference_id = ${batchId})
              order by p.sku`)
          ).rows;
    if (later.length > 0) {
      throw fail(
        HttpStatus.CONFLICT,
        'IMPORT_REVERT_BLOCKED',
        `No se puede revertir: estos productos ya tuvieron otros movimientos: ${later
          .map((r) => r.sku)
          .join(', ')}. Corrige con ajustes.`,
      );
    }
    const initial = await tx
      .select({ id: stockMovement.id })
      .from(stockMovement)
      .where(
        and(
          eq(stockMovement.organizationId, org),
          eq(stockMovement.type, 'INITIAL_STOCK'),
          eq(stockMovement.referenceType, 'import_batch'),
          eq(stockMovement.referenceId, batchId),
        ),
      )
      .orderBy(asc(stockMovement.createdAt), asc(stockMovement.id));
    return { batch, productIds, movementIds: initial.map((m) => m.id) };
  }

  private async require(actor: ImportActor, key: PermissionKey): Promise<void> {
    if (!(await this.permissions.has(actor.account, key))) throw new ForbiddenException();
  }

  private async find(
    db: Database | Transaction,
    actor: ImportActor,
    batchId: string,
    options: { lock?: boolean } = {},
  ) {
    const query = db
      .select()
      .from(importBatch)
      .where(
        and(
          eq(importBatch.id, batchId),
          eq(importBatch.organizationId, actor.account.organizationId),
        ),
      );
    const [batch] = options.lock ? await query.for('update') : await query;
    if (!batch) throw new NotFoundException();
    return batch;
  }

  private async rowsOf(
    db: Database | Transaction,
    organizationId: string,
    batchId: string,
  ): Promise<BatchRow[]> {
    const rows = await db
      .select({
        id: importBatchRow.id,
        rowNumber: importBatchRow.rowNumber,
        data: importBatchRow.data,
        existingProductId: importBatchRow.existingProductId,
      })
      .from(importBatchRow)
      .where(
        and(eq(importBatchRow.organizationId, organizationId), eq(importBatchRow.batchId, batchId)),
      )
      .orderBy(asc(importBatchRow.rowNumber));
    return rows.map((r) => ({ ...r, data: r.data as StoredRow }));
  }

  /**
   * IMP-12: por fila, el producto que ya existe con su código interno, o el campo (OEM o proveedor)
   * que coincide con un producto existente si la fila no trae código interno (Q-3).
   */
  private async matchExisting(
    db: Database | Transaction,
    organizationId: string,
    rows: readonly NormalizedProductRow[],
  ): Promise<
    Map<number, { existingProductId?: string; possibleDuplicate?: 'oem' | 'supplierCode' }>
  > {
    const wanted = new Set<string>();
    for (const r of rows) {
      for (const code of [r.internalCode, r.oem, r.supplierCode]) {
        if (code) wanted.add(normalizeImportCode(code));
      }
    }
    const found = new Map<string, { type: string; productId: string }[]>();
    if (wanted.size > 0) {
      const result = await db.execute<{ code: string; type: string; product_id: string }>(sql`
        select normalized_code as code, type::text as type, product_id
        from product_code
        where organization_id = ${organizationId}
          and normalized_code = any(${pgArrayLiteral([...wanted])}::text[])`);
      for (const r of result.rows) {
        found.set(r.code, [
          ...(found.get(r.code) ?? []),
          { type: r.type, productId: r.product_id },
        ]);
      }
    }
    const matches = new Map<
      number,
      { existingProductId?: string; possibleDuplicate?: 'oem' | 'supplierCode' }
    >();
    for (const r of rows) {
      if (r.internalCode) {
        const internal = (found.get(normalizeImportCode(r.internalCode)) ?? []).find(
          (f) => f.type === 'INTERNAL',
        );
        if (internal) matches.set(r.rowNumber, { existingProductId: internal.productId });
        continue;
      }
      const field = (['oem', 'supplierCode'] as const).find(
        (f) => r[f] && found.has(normalizeImportCode(r[f])),
      );
      if (field) matches.set(r.rowNumber, { possibleDuplicate: field });
    }
    return matches;
  }

  /** Ubicaciones (normalizadas como el kardex) que no existen en la sucursal, con sus filas. */
  /** Los vehículos que nombran las filas, sin repetir, con cuántas filas los usan. */
  private vehiclesOf(
    rows: readonly BatchRowLike[],
  ): Map<string, { fit: VehicleFit; rows: number }> {
    const vehicles = new Map<string, { fit: VehicleFit; rows: number }>();
    for (const row of rows) {
      for (const fit of row.compatibilities ?? []) {
        const key = vehicleKey(fit);
        const current = vehicles.get(key);
        vehicles.set(key, { fit: current?.fit ?? fit, rows: (current?.rows ?? 0) + 1 });
      }
    }
    return vehicles;
  }

  /**
   * Ids de los vehículos que ya existen, por clave. La clave natural se calcula en la base, igual que
   * la columna generada de `vehicle`, con el rango de años como generación (PD-14).
   */
  private async existingVehicles(
    db: Database | Transaction,
    organizationId: string,
    fits: readonly VehicleFit[],
  ): Promise<Map<string, string>> {
    if (fits.length === 0) return new Map();
    const result = await db.execute<{ id: string; idx: number }>(sql`
      select v.id, k.idx::int as idx
      from unnest(${pgArrayLiteral(fits.map((f) => f.make))}::text[],
                  ${pgArrayLiteral(fits.map((f) => f.model))}::text[],
                  ${pgArrayLiteral(fits.map((f) => yearRange(f)))}::text[])
           with ordinality as k(make, model, generation, idx)
      join vehicle v on v.organization_id = ${organizationId}
        and v.natural_key = lower(immutable_unaccent(k.make || '|' || k.model || '|' || k.generation || '|'))`);
    return new Map(result.rows.map((r) => [vehicleKey(fits[r.idx - 1]!), r.id]));
  }

  /** PD-14: vehículos de la hoja Compatibilidad que no existen, con cuántas filas los usan. */
  private async newVehicles(
    db: Database | Transaction,
    organizationId: string,
    rows: readonly BatchRowLike[],
  ): Promise<NamedCount[]> {
    const vehicles = this.vehiclesOf(rows);
    const existing = await this.existingVehicles(
      db,
      organizationId,
      [...vehicles.values()].map((v) => v.fit),
    );
    return [...vehicles.entries()]
      .filter(([key]) => !existing.has(key))
      .map(([, v]) => ({ name: vehicleLabel(v.fit), rows: v.rows }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  /**
   * Ids de los vehículos del lote: crea los que faltan solo si se aceptaron. Uno sin aceptar es 409,
   * como una marca nueva (PD-14).
   */
  private async resolveVehicles(
    tx: Transaction,
    organizationId: string,
    rows: readonly BatchRowLike[],
    accepted: readonly string[],
  ): Promise<Map<string, string>> {
    const vehicles = [...this.vehiclesOf(rows).values()].map((v) => v.fit);
    const ids = await this.existingVehicles(tx, organizationId, vehicles);
    const missing = vehicles.filter((fit) => !ids.has(vehicleKey(fit)));
    const acceptedLabels = new Set(accepted.map(foldLabel));
    const notAccepted = missing.filter((fit) => !acceptedLabels.has(foldLabel(vehicleLabel(fit))));
    if (notAccepted.length > 0) {
      throw fail(
        HttpStatus.CONFLICT,
        'IMPORT_NEW_VEHICLES_NOT_ACCEPTED',
        `Hay vehículos nuevos sin aceptar: ${notAccepted.map(vehicleLabel).join(', ')}.`,
      );
    }
    if (missing.length > 0) {
      await tx
        .insert(vehicle)
        .values(
          missing.map((fit) => ({
            organizationId,
            make: fit.make,
            model: fit.model,
            generation: yearRange(fit),
            yearFrom: fit.yearFrom,
            yearTo: fit.yearTo,
          })),
        )
        .onConflictDoNothing();
      for (const [key, id] of await this.existingVehicles(tx, organizationId, missing)) {
        ids.set(key, id);
      }
    }
    return ids;
  }

  private async newLocations(
    db: Database | Transaction,
    organizationId: string,
    branchId: string,
    texts: readonly (string | null)[],
  ): Promise<NamedCount[]> {
    const counts = new Map<string, number>();
    for (const text of texts) {
      if (!text) continue;
      const code = normalizeLocation(text);
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    if (counts.size === 0) return [];
    const result = await db.execute<{ code: string }>(sql`
      select code from location
      where organization_id = ${organizationId} and branch_id = ${branchId}
        and code = any(${pgArrayLiteral([...counts.keys()])}::text[])`);
    const existing = new Set(result.rows.map((r) => r.code));
    return [...counts.entries()]
      .filter(([code]) => !existing.has(code))
      .map(([name, rows]) => ({ name, rows }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  /** IMP-13: marcas o categorías (de primer nivel) que no existen, con cuántas filas las usan. */
  private async newNames(
    db: Database | Transaction,
    organizationId: string,
    kind: 'brand' | 'category',
    names: readonly (string | null)[],
  ): Promise<NamedCount[]> {
    const counts = new Map<string, NamedCount>();
    for (const name of names) {
      if (!name) continue;
      const key = lowerKey(name);
      const current = counts.get(key);
      counts.set(key, { name: current?.name ?? name.trim(), rows: (current?.rows ?? 0) + 1 });
    }
    if (counts.size === 0) return [];
    const existing = await this.existingNames(db, organizationId, kind, [...counts.keys()]);
    return [...counts.entries()]
      .filter(([key]) => !existing.has(key))
      .map(([, value]) => value)
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  private async existingNames(
    db: Database | Transaction,
    organizationId: string,
    kind: 'brand' | 'category',
    keys: readonly string[],
  ): Promise<Map<string, string>> {
    // La misma expresión que los índices únicos (0027, H6): con la collation ICU raíz, lower() baja las
    // tildes como toLowerCase de JavaScript, sea cual sea la collation de la base.
    const table = kind === 'brand' ? sql`brand` : sql`category`;
    const rootOnly = kind === 'category' ? sql`and parent_id is null` : sql``;
    const result = await db.execute<{ id: string; key: string }>(sql`
      select id, lower(name collate "und-x-icu") as key from ${table}
      where organization_id = ${organizationId} ${rootOnly}
        and lower(name collate "und-x-icu") = any(${pgArrayLiteral(keys)}::text[])`);
    return new Map(result.rows.map((r) => [r.key, r.id]));
  }

  /** Ids por nombre (en minúsculas); crea las nuevas solo si se aceptaron y hay permiso. */
  private async resolveNames(
    tx: Transaction,
    actor: ImportActor,
    kind: 'brand' | 'category',
    names: readonly (string | null)[],
    accepted: readonly string[],
  ): Promise<Map<string, string>> {
    const wanted = new Map<string, string>();
    for (const name of names) if (name) wanted.set(lowerKey(name), name.trim());
    if (wanted.size === 0) return new Map();
    const ids = await this.existingNames(tx, actor.account.organizationId, kind, [
      ...wanted.keys(),
    ]);
    const missing = [...wanted.entries()].filter(([key]) => !ids.has(key));
    if (missing.length === 0) return ids;
    const acceptedKeys = new Set(accepted.map(lowerKey));
    const notAccepted = missing.filter(([key]) => !acceptedKeys.has(key)).map(([, name]) => name);
    const label = kind === 'brand' ? 'marcas' : 'categorías';
    if (notAccepted.length > 0) {
      throw fail(
        HttpStatus.CONFLICT,
        kind === 'brand' ? 'IMPORT_NEW_BRANDS_NOT_ACCEPTED' : 'IMPORT_NEW_CATEGORIES_NOT_ACCEPTED',
        `Hay ${label} nuevas sin aceptar: ${notAccepted.join(', ')}.`,
      );
    }
    await this.require(actor, kind === 'brand' ? 'marca.gestionar' : 'categoria.gestionar');
    const catalogActor = { organizationId: actor.account.organizationId, canEditMargins: false };
    for (const [key, name] of missing) {
      ids.set(key, await this.catalogSettings.createNamedIn(tx, catalogActor, kind, name));
    }
    return ids;
  }
}
