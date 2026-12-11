import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Database } from '@sisrep/db';
import type { TokenScope } from '@sisrep/shared';
import type { FastifyRequest } from 'fastify';
import { Inject } from '@nestjs/common';
import { recordPlatformEvent } from '../../../infra/audit/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import {
  ALLOWED_SCOPES,
  PLATFORM_ROUTE,
  type PlatformRouteOptions,
  PUBLIC_ROUTE,
  PublicHttpError,
  requestContext,
  SELF_ROUTE,
  SUPPORT_ALLOWED,
} from '../../../infra/http/index.js';
import type { AccountState } from './account-state.js';
import { PlatformSessionService, type PlatformAuth } from './platform-session.service.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

export interface RequestAuth {
  account: AccountState;
  sessionId: string;
  branchId: string | null;
  scope: TokenScope;
  // Último TOTP verificado en esta sesión (paso reciente, ADR-025 §2).
  mfaVerifiedAt: Date | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: RequestAuth;
    platformAuth?: PlatformAuth;
  }
}

// Guard global: toda ruta exige un access token válido salvo las @Public() (ADR-005 §2). Además de
// la firma, consulta la sesión en cada request: revocación, vencimiento, inactividad, usuario
// desactivado y perm_version (AUTH-09).
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly platformSessions: PlatformSessionService,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, targets)) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    // Las rutas de plataforma piden su propio token; las de tienda, el de tienda (ADR-039).
    const platform = this.reflector.getAllAndOverride<PlatformRouteOptions>(
      PLATFORM_ROUTE,
      targets,
    );
    if (platform) {
      request.platformAuth = await this.platformSessions.authorize(token, request.method, platform);
      return true;
    }
    const claims = token ? await this.tokens.verify(token) : null;
    if (!claims) throw new UnauthorizedException();

    const session = await this.sessions.activeSession(claims.sid);
    if (
      !session ||
      session.userId !== claims.sub ||
      session.account.organizationId !== claims.org ||
      session.account.permVersion !== claims.pv
    ) {
      throw new UnauthorizedException();
    }

    const allowed = this.reflector.getAllAndOverride<TokenScope[]>(ALLOWED_SCOPES, targets) ?? [
      'full',
    ];
    if (!allowed.includes(claims.scope)) throw new ForbiddenException();
    const isSupport = session.account.isSupport;
    // El soporte no tiene cuenta propia que administrar (contraseña, 2FA, sesiones).
    if (
      isSupport &&
      this.reflector.getAllAndOverride(SELF_ROUTE, targets) &&
      !this.reflector.getAllAndOverride<boolean>(SUPPORT_ALLOWED, targets)
    ) {
      throw new PublicHttpError(
        403,
        'SUPPORT_NOT_ALLOWED',
        'Una sesión de soporte no puede cambiar la cuenta.',
      );
    }

    request.auth = {
      account: session.account,
      sessionId: claims.sid,
      branchId: session.activeBranchId,
      scope: claims.scope,
      mfaVerifiedAt: session.mfaVerifiedAt,
    };
    const store = requestContext.current();
    if (store) {
      store.organizationId = session.account.organizationId;
      store.actorUserId = session.account.id;
      if (session.activeBranchId) store.branchId = session.activeBranchId;
      if (isSupport) store.platformAdminId = session.platformAdminId!;
    }
    // ADR-039: todo lo que el soporte intenta cambiar queda registrado, además del evento de cada
    // operación (hay mutaciones sin evento propio).
    if (isSupport && request.method !== 'GET' && request.method !== 'HEAD') {
      await recordPlatformEvent(this.db, {
        action: 'support.request',
        platformAdminId: session.platformAdminId,
        organizationId: session.account.organizationId,
        entityType: 'auth_session',
        entityId: claims.sid,
        details: { method: request.method, route: request.routeOptions.url ?? '' },
      });
    }
    await this.sessions.touch(claims.sid);
    return true;
  }
}
