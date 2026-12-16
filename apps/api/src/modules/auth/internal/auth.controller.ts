import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { type Database } from '@sisrep/db';
import { PERMISSIONS, TOKEN_SCOPES } from '@sisrep/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../../../infra/config/index.js';
import { DATABASE } from '../../../infra/database/index.js';
import {
  AllowScopes,
  EMPTY_INPUT,
  NO_INPUT,
  Public,
  Self,
  SupportAllowed,
  ZodPipe,
} from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { PermissionService } from '../../access/index.js';
import {
  accessibleBranchIdByCode,
  accessibleBranches,
  accessibleBranchIds,
} from './account-state.js';
import type { RequestAuth } from './auth.guard.js';
import { LoginService } from './login.service.js';
import { PasswordService } from './password.service.js';
import { PlatformSessionService } from './platform-session.service.js';
import { clearRefreshCookie, REFRESH_COOKIE, setRefreshCookie } from './refresh-token.js';
import {
  activeBranchBody,
  type ChangePasswordBody,
  changePasswordBody,
  reauthBody,
  type LoginBody,
  loginBody,
  meResponse,
  sessionsResponse,
  tokenResponse,
} from './schemas.js';
import { type IssuedTokens, RefreshRejectedError, SessionService } from './session.service.js';

// Ráfagas en /auth/* por IP (SEC-07), aparte del retraso progresivo del login. [SUPUESTO]: 20 en
// 10 s alcanza para que todos los vendedores de una sucursal entren a la vez detrás de una IP.
export const AUTH_BURST_LIMIT = { max: 20, timeWindow: 10_000 };
const rateLimited = RouteConfig({ rateLimit: AUTH_BURST_LIMIT });

type TokenResponse = z.infer<typeof tokenResponse>;

export function clientMeta(request: FastifyRequest) {
  return { ip: request.ip || null, userAgent: request.headers['user-agent'] ?? null };
}

export function authOf(request: FastifyRequest): RequestAuth {
  // El guard global lo completa antes de cualquier ruta no pública.
  if (!request.auth) throw new UnauthorizedException();
  return request.auth;
}

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DATABASE) private readonly db: Database,
    private readonly logins: LoginService,
    private readonly sessions: SessionService,
    private readonly passwords: PasswordService,
    private readonly permissions: PermissionService,
    private readonly platformSessions: PlatformSessionService,
  ) {}

  @Post('login')
  @Public()
  @rateLimited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Inicia sesión con usuario y contraseña',
    tags: ['auth'],
    body: loginBody,
    responses: {
      200: {
        description: 'Sesión creada; el refresh viaja en una cookie HttpOnly',
        schema: tokenResponse,
      },
      401: { description: 'Credenciales rechazadas (mismo mensaje para cualquier motivo)' },
      429: {
        description:
          'Demasiados intentos (LOGIN_THROTTLED, con Retry-After) o demasiadas solicitudes desde esta IP',
      },
    },
  })
  async login(
    @Body(new ZodPipe(loginBody)) body: LoginBody,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TokenResponse> {
    // Un navegador manda Origin: si viene, tiene que ser de la web propia.
    this.assertOrigin(request, { required: false });
    return this.respondWithTokens(reply, await this.logins.login(body, clientMeta(request)));
  }

  @Post('refresh')
  @Public()
  @rateLimited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Rota el refresh token (cookie) y emite un access token nuevo',
    tags: ['auth'],
    responses: {
      200: { description: 'Tokens nuevos', schema: tokenResponse },
      401: { description: 'Refresh inválido, vencido o reutilizado (la sesión se revoca)' },
      403: { description: 'Origin no permitido' },
    },
  })
  async refresh(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TokenResponse> {
    this.assertOrigin(request, { required: true });
    const raw = request.cookies[REFRESH_COOKIE];
    if (!raw) throw new UnauthorizedException();
    try {
      // La cookie es la misma para las dos identidades: se mira de quién es el refresh.
      const tokens = (await this.platformSessions.owns(raw))
        ? await this.platformSessions.refresh(raw)
        : await this.sessions.refresh(raw);
      return this.respondWithTokens(reply, tokens);
    } catch (error) {
      if (!(error instanceof RefreshRejectedError)) throw error;
      this.clearRefreshCookie(reply);
      throw new UnauthorizedException();
    }
  }

  @Post('password')
  @Self({ body: changePasswordBody, query: EMPTY_INPUT })
  @AllowScopes('password_change', 'full')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Cambia la contraseña propia; revoca todas las sesiones y abre una nueva',
    tags: ['auth'],
    body: changePasswordBody,
    responses: {
      200: { description: 'Tokens de la sesión nueva', schema: tokenResponse },
      401: { description: 'Contraseña actual incorrecta (mismo mensaje que el login)' },
      422: { description: 'La contraseña nueva no cumple la política' },
      429: { description: 'Demasiados intentos (LOGIN_THROTTLED, con Retry-After)' },
    },
  })
  async changePassword(
    @Body(new ZodPipe(changePasswordBody)) body: ChangePasswordBody,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TokenResponse> {
    const tokens = await this.passwords.changePassword(authOf(request), body, clientMeta(request));
    return this.respondWithTokens(reply, tokens);
  }

  @Post('reauth')
  @Self({ body: reauthBody, query: EMPTY_INPUT })
  @HttpCode(204)
  @rateLimited
  @ApiDoc({
    summary: 'Confirma la contraseña: renueva el paso reciente para enrolar el 2FA (ADR-031)',
    tags: ['auth'],
    body: reauthBody,
    responses: {
      204: { description: 'Paso reciente registrado' },
      401: { description: 'Contraseña incorrecta (mismo mensaje que el login)' },
      429: { description: 'Demasiados intentos (LOGIN_THROTTLED, con Retry-After)' },
    },
  })
  async reauth(
    @Body(new ZodPipe(reauthBody)) body: z.infer<typeof reauthBody>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.passwords.reauthenticate(authOf(request), body.currentPassword, clientMeta(request));
  }

  @Post('logout')
  @SupportAllowed()
  @Self(NO_INPUT)
  @AllowScopes(...TOKEN_SCOPES)
  @HttpCode(204)
  @ApiDoc({
    summary: 'Cierra la sesión actual',
    tags: ['auth'],
    responses: { 204: { description: 'Sesión cerrada' } },
  })
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const { sessionId, account } = authOf(request);
    await this.sessions.revoke(sessionId, 'LOGOUT');
    // La sesión de soporte no tiene refresh: la cookie del navegador es la de la plataforma.
    if (!account.isSupport) this.clearRefreshCookie(reply);
  }

  @Post('logout-all')
  @Self(NO_INPUT)
  @AllowScopes(...TOKEN_SCOPES)
  @HttpCode(204)
  @ApiDoc({
    summary: 'Cierra todas las sesiones del usuario',
    tags: ['auth'],
    responses: { 204: { description: 'Sesiones cerradas' } },
  })
  async logoutAll(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.sessions.revokeAll(authOf(request).account);
    this.clearRefreshCookie(reply);
  }

  @Get('sessions')
  @Self(NO_INPUT)
  @ApiDoc({
    summary: 'Sesiones abiertas del usuario',
    tags: ['auth'],
    responses: { 200: { description: 'Sesiones', schema: sessionsResponse } },
  })
  async listSessions(@Req() request: FastifyRequest): Promise<z.infer<typeof sessionsResponse>> {
    const auth = authOf(request);
    const rows = await this.sessions.list(auth.account.id);
    return {
      sessions: rows.map((s) => ({
        ...s,
        current: s.id === auth.sessionId,
        createdAt: s.createdAt.toISOString(),
        lastSeenAt: s.lastSeenAt.toISOString(),
      })),
    };
  }

  // ADR-024 §1: solo full. Los alcances restringidos solo cambian la contraseña o cierran sesión.
  @Get('me')
  @SupportAllowed()
  @Self(NO_INPUT)
  @ApiDoc({
    summary: 'Usuario y sesión actuales',
    tags: ['auth'],
    responses: { 200: { description: 'Usuario y sesión', schema: meResponse } },
  })
  async me(@Req() request: FastifyRequest): Promise<z.infer<typeof meResponse>> {
    const { account, sessionId, branchId, scope } = authOf(request);
    return {
      user: { id: account.id, username: account.username, status: account.status },
      organizationId: account.organizationId,
      sessionId,
      activeBranchId: branchId,
      accessibleBranchIds: await accessibleBranchIds(this.db, account),
      scope,
      branches: await accessibleBranches(this.db, account),
      permissions: await this.effectivePermissions(account, branchId),
    };
  }

  private async effectivePermissions(account: RequestAuth['account'], branchId: string | null) {
    const keys: string[] = [];
    for (const p of PERMISSIONS) {
      const where = p.scope === 'BRANCH' ? branchId : null;
      if (await this.permissions.has(account, p.key, where)) keys.push(p.key);
    }
    return keys;
  }

  @Post('active-branch')
  @SupportAllowed()
  @Self({ body: activeBranchBody, query: EMPTY_INPUT })
  @HttpCode(200)
  @ApiDoc({
    summary: 'Cambia la sucursal activa de la sesión',
    tags: ['auth'],
    body: activeBranchBody,
    responses: {
      200: { description: 'Access token nuevo con la sucursal elegida', schema: tokenResponse },
      404: { description: 'Sucursal inexistente o sin acceso' },
    },
  })
  async setActiveBranch(
    @Body(new ZodPipe(activeBranchBody)) body: z.infer<typeof activeBranchBody>,
    @Req() request: FastifyRequest,
  ): Promise<TokenResponse> {
    const { account, sessionId, mfaVerifiedAt } = authOf(request);
    // Sin acceso o inexistente: 404, para no revelar que existe (ADR-006 §4).
    const branchId = await accessibleBranchIdByCode(this.db, account, body.branchCode);
    if (!branchId) throw new NotFoundException();
    await this.sessions.setActiveBranch(sessionId, branchId);
    return this.body(
      await this.sessions.accessToken(account, sessionId, branchId, mfaVerifiedAt !== null),
    );
  }

  private assertOrigin(request: FastifyRequest, { required }: { required: boolean }): void {
    const origin = request.headers.origin;
    if (origin === undefined && !required) return;
    if (!origin || !this.config.auth.allowedOrigins.includes(origin)) {
      throw new ForbiddenException();
    }
  }

  private respondWithTokens(reply: FastifyReply, tokens: IssuedTokens): TokenResponse {
    if (tokens.refreshToken) setRefreshCookie(reply, tokens.refreshToken);
    return this.body(tokens);
  }

  private clearRefreshCookie(reply: FastifyReply): void {
    clearRefreshCookie(reply);
  }

  private body(tokens: IssuedTokens): TokenResponse {
    return {
      accessToken: tokens.accessToken,
      tokenType: 'Bearer',
      expiresIn: tokens.expiresIn,
      scope: tokens.scope,
      kind: tokens.kind,
    };
  }
}
