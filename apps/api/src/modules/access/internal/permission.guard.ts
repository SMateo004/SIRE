import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { readRouteAccess, type RouteTarget, ZodPipe } from '../../../infra/http/index.js';
import { isBranchScoped } from './permission-scope.js';
import { PermissionService } from './permission.service.js';

// ADR-006 §4: guard global que deniega por defecto. Corre después de AuthGuard (mismo módulo, en ese
// orden), que ya comprobó la sesión y el alcance del token.
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly permissions: PermissionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = readRouteAccess(context.getHandler(), context.getClass() as RouteTarget);
    if (access?.kind === 'public') return true;
    // Las de plataforma las resuelve entero AuthGuard (otra identidad, otro token).
    if (access?.kind === 'platform') return true;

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

    if (access.branchParam !== undefined) {
      const fromPath = (request.params as Record<string, string | undefined>)[access.branchParam];
      if (!fromPath) throw new NotFoundException();
      await this.permissions.requireInBranch(auth, access.key, fromPath);
      return true;
    }

    const branchId = isBranchScoped(access.key) ? auth.branchId : null;
    if (!(await this.permissions.has(auth.account, access.key, branchId))) {
      throw new ForbiddenException();
    }
    return true;
  }
}
