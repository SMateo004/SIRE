import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { mergeMap, type Observable } from 'rxjs';
import { readSensitiveFields, type SensitiveFieldRule } from '../../../infra/http/index.js';
import { PermissionService, type PermissionSubject } from './permission.service.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function withoutFields(value: unknown, hidden: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((item) => withoutFields(item, hidden));
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !hidden.has(key))
      .map(([key, child]) => [key, withoutFields(child, hidden)]),
  );
}

// ADR-006 §4: sin el permiso, el campo no viaja. No se manda nulo ni se deja al frontend ocultarlo.
@Injectable()
export class SensitiveFieldsInterceptor implements NestInterceptor {
  constructor(private readonly permissions: PermissionService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const rules = readSensitiveFields(context.getHandler());
    if (rules.length === 0) return next.handle();
    const account = context.switchToHttp().getRequest<FastifyRequest>().auth?.account;
    return next
      .handle()
      .pipe(
        mergeMap(async (body: unknown) =>
          withoutFields(body, await this.hiddenFields(account, rules)),
        ),
      );
  }

  private async hiddenFields(
    account: PermissionSubject | undefined,
    rules: readonly SensitiveFieldRule[],
  ): Promise<Set<string>> {
    const hidden = new Set<string>();
    for (const rule of rules) {
      if (!account || !(await this.hasAny(account, [rule.permission].flat()))) {
        rule.fields.forEach((field) => hidden.add(field));
      }
    }
    return hidden;
  }

  private async hasAny(
    account: PermissionSubject,
    keys: readonly SensitiveFieldRule['permission'][],
  ): Promise<boolean> {
    for (const key of keys.flat()) if (await this.permissions.has(account, key)) return true;
    return false;
  }
}
