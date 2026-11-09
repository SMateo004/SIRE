import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PERMISSIONS, type PermissionKey } from '@sisrep/shared';
import type { FastifyRequest } from 'fastify';
import { readRouteAccess, type RouteTarget, ZodPipe } from '../../../infra/http/index.js';
import { PermissionService } from './permission.service.js';

const BRANCH_SCOPED = new Set<PermissionKey>(
  PERMISSIONS.filter((p) => p.scope === 'BRANCH').map((p) => p.key),
);

// ADR-006 §4: guard global que deniega por defecto. Corre después de AuthGuard (mismo módulo, en ese
// orden), que ya comprobó la sesión y el alcance del token.
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly permissions: PermissionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = readRouteAccess(context.getHandler(), context.getClass() as RouteTarget);
    if (access?.kind === 'public') return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const auth = request.auth;
    if (!auth) throw new UnauthorizedException();
    // La comprobación al iniciar no deja llegar aquí una ruta sin declarar: segunda barrera.
    if (!access) throw new ForbiddenException();
    if (access.kind === 'self') {
      // Después de la sesión: sin token da 401, no 422. Una ruta sin cuerpo lo tiene indefinido.
      new ZodPipe(access.schemas.body).transform(request.body ?? {});
      new ZodPipe(access.schemas.query).transform(request.query ?? {});
      return true;
    }

    const branchId = BRANCH_SCOPED.has(access.key) ? auth.branchId : null;
    if (!(await this.permissions.has(auth.account, access.key, branchId))) {
      throw new ForbiddenException();
    }
    return true;
  }
}
