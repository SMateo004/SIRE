import { createHash } from 'node:crypto';
import {
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
  UseInterceptors,
} from '@nestjs/common';
import type { Database } from '@sisrep/db';
import { sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { from, type Observable, switchMap } from 'rxjs';
import { DATABASE } from '../database/index.js';
import { PublicHttpError } from '../http/index.js';

// Doble envío (OLEADA 5): un doble clic o un reintento de la red con la misma clave de idempotencia
// (cabecera Idempotency-Key, un UUID que la web genera por intento) ejecuta la operación UNA vez.
// - La primera petición reserva la clave (tabla idempotency_key, IDEM-01) antes de hacer nada.
// - Una segunda con la misma clave y el mismo cuerpo espera a que la primera termine y devuelve la
//   MISMA respuesta (cabecera Idempotent-Replayed: true), sin volver a ejecutar.
// - La misma clave con otro cuerpo u otra ruta es un error (422): la clave es de una sola operación.
// - Si la primera falla, la clave se libera: el reintento puede ejecutarse.
// Sin la cabecera la petición pasa como siempre: las operaciones que ya son de un solo uso por su
// estado (enviar, recibir, cerrar) siguen protegidas por él.
export const IDEMPOTENCY_HEADER = 'idempotency-key';
const TTL_MS = 24 * 3_600_000;
const POLL_MS = 40;
const MAX_WAIT_MS = 20_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Authed {
  auth?: { account: { id: string; organizationId: string } };
}

export const requestHash = (route: string, body: unknown): Buffer =>
  createHash('sha256')
    .update(`${route}\n${JSON.stringify(body ?? null)}`)
    .digest();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest & Authed>();
    const reply = http.getResponse<FastifyReply>();
    const raw = request.headers[IDEMPOTENCY_HEADER];
    const key = Array.isArray(raw) ? raw[0] : raw;
    if (key === undefined) return next.handle();
    if (!UUID.test(key) || !request.auth) {
      throw new PublicHttpError(
        422,
        'IDEMPOTENCY_KEY_INVALID',
        'La clave de la operación no es válida.',
      );
    }
    const { id: userId, organizationId } = request.auth.account;
    const route = `${request.method} ${request.routeOptions.url ?? request.url}`;
    const hash = requestHash(route, request.body);
    return from(
      this.guarded({ organizationId, userId, key: key.toLowerCase(), route, hash }, reply, next),
    ).pipe(switchMap((value) => from(Promise.resolve(value))));
  }

  private async guarded(
    id: { organizationId: string; userId: string; key: string; route: string; hash: Buffer },
    reply: FastifyReply,
    next: CallHandler,
  ): Promise<unknown> {
    const reserved = await this.reserve(id);
    if (reserved) {
      try {
        const body = await new Promise<unknown>((resolve, reject) => {
          next
            .handle()
            .subscribe({ next: resolve, error: reject, complete: () => resolve(undefined) });
        });
        await this.complete(id, reply.statusCode, body);
        return body;
      } catch (error) {
        await this.release(id);
        throw error;
      }
    }
    const stored = await this.waitForResult(id);
    void reply.header('idempotent-replayed', 'true');
    return stored;
  }

  /** true si esta petición ganó la clave. */
  private async reserve(id: {
    organizationId: string;
    userId: string;
    key: string;
    route: string;
    hash: Buffer;
  }) {
    const result = await this.db.execute(sql`
      insert into idempotency_key (organization_id, user_id, key, route, request_hash, expires_at)
      values (${id.organizationId}, ${id.userId}, ${id.key}, ${id.route}, ${id.hash}, now() + ${`${TTL_MS} milliseconds`}::interval)
      on conflict (organization_id, user_id, key) do nothing
      returning key`);
    return result.rows.length === 1;
  }

  private async complete(
    id: { organizationId: string; userId: string; key: string },
    status: number,
    body: unknown,
  ) {
    await this.db.execute(sql`
      update idempotency_key set status = 'COMPLETED', response_status = ${status},
        response_body = ${JSON.stringify(body ?? null)}::jsonb
      where organization_id = ${id.organizationId} and user_id = ${id.userId} and key = ${id.key}`);
  }

  private async release(id: { organizationId: string; userId: string; key: string }) {
    await this.db.execute(sql`
      delete from idempotency_key
      where organization_id = ${id.organizationId} and user_id = ${id.userId} and key = ${id.key}
        and status = 'IN_PROGRESS'`);
  }

  private async waitForResult(id: {
    organizationId: string;
    userId: string;
    key: string;
    route: string;
    hash: Buffer;
  }): Promise<unknown> {
    const deadline = Date.now() + MAX_WAIT_MS;
    for (;;) {
      const { rows } = await this.db.execute(sql`
        select route, request_hash, status, response_body
        from idempotency_key
        where organization_id = ${id.organizationId} and user_id = ${id.userId} and key = ${id.key}`);
      const row = rows[0] as
        | { route: string; request_hash: Buffer | string; status: string; response_body: unknown }
        | undefined;
      if (row === undefined) {
        // La primera falló y soltó la clave: esta la reserva y se ejecuta de verdad.
        throw new PublicHttpError(
          409,
          'IDEMPOTENCY_RETRY',
          'La operación anterior no se completó. Vuelve a intentarlo.',
        );
      }
      const same =
        Buffer.from(row.request_hash as Buffer).equals(id.hash) && row.route === id.route;
      if (!same) {
        throw new PublicHttpError(
          422,
          'IDEMPOTENCY_KEY_REUSED',
          'Esa clave ya se usó para otra operación.',
        );
      }
      if (row.status === 'COMPLETED') return row.response_body ?? undefined;
      if (Date.now() > deadline) {
        throw new PublicHttpError(
          409,
          'REQUEST_IN_PROGRESS',
          'La operación sigue en curso. Espera unos segundos y revisa antes de repetirla.',
        );
      }
      await sleep(POLL_MS);
    }
  }
}

/** Marca una ruta POST como protegida contra el doble envío (cabecera Idempotency-Key). */
export const Idempotent = () => applyDecorators(UseInterceptors(IdempotencyInterceptor));
