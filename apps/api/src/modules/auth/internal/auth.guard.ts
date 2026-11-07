import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { TokenScope } from '@sisrep/shared';
import type { FastifyRequest } from 'fastify';
import { ALLOWED_SCOPES, PUBLIC_ROUTE, requestContext } from '../../../infra/http/index.js';
import type { AccountState } from './account-state.js';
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
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, targets)) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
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
    }
    await this.sessions.touch(claims.sid);
    return true;
  }
}
