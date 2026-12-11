import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { platformMeResponse, TOKEN_SCOPES } from '@sisrep/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { PlatformSelf, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { AUTH_BURST_LIMIT, clientMeta } from './auth.controller.js';
import { PlatformAuthService } from './platform-auth.service.js';
import type { PlatformAuth } from './platform-session.service.js';
import { clearRefreshCookie, setRefreshCookie } from './refresh-token.js';
import {
  type ChangePasswordBody,
  changePasswordBody,
  mfaCodeBody,
  mfaConfirmResponse,
  mfaEnrollResponse,
  mfaVerifyBody,
  recoveryCodesResponse,
  tokenResponse,
} from './schemas.js';
import type { IssuedTokens } from './session.service.js';

const rateLimited = RouteConfig({ rateLimit: AUTH_BURST_LIMIT });

export function platformAuthOf(request: FastifyRequest): PlatformAuth {
  // El guard global lo completa en toda ruta de plataforma; sin él, nada.
  if (!request.platformAuth) throw new UnauthorizedException();
  return request.platformAuth;
}

function tokenBody(tokens: IssuedTokens): z.infer<typeof tokenResponse> {
  return {
    accessToken: tokens.accessToken,
    tokenType: 'Bearer',
    expiresIn: tokens.expiresIn,
    scope: tokens.scope,
    kind: tokens.kind,
  };
}

function noStore(reply: FastifyReply): void {
  void reply.header('cache-control', 'no-store');
}

// Cuenta del admin de plataforma (ADR-039). El ingreso y el refresh son los de /auth.
@Controller('plataforma/auth')
export class PlatformAuthController {
  constructor(private readonly platform: PlatformAuthService) {}

  @Post('password')
  @PlatformSelf('password_change', 'full')
  @rateLimited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Admin de plataforma: cambia su contraseña; abre una sesión nueva',
    tags: ['plataforma'],
    body: changePasswordBody,
    responses: { 200: { description: 'Tokens', schema: tokenResponse } },
  })
  async changePassword(
    @Body(new ZodPipe(changePasswordBody)) body: ChangePasswordBody,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const tokens = await this.platform.changePassword(
      platformAuthOf(request),
      body,
      clientMeta(request),
    );
    if (tokens.refreshToken) setRefreshCookie(reply, tokens.refreshToken);
    return tokenBody(tokens);
  }

  @Post('mfa/enroll')
  @PlatformSelf('mfa_enroll', 'full')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Admin de plataforma: inicia el 2FA (URI otpauth)',
    tags: ['plataforma'],
    responses: { 200: { description: 'URI otpauth', schema: mfaEnrollResponse } },
  })
  async enroll(@Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    noStore(reply);
    return this.platform.startEnrollment(platformAuthOf(request));
  }

  @Post('mfa/enroll/confirm')
  @PlatformSelf('mfa_enroll', 'full')
  @rateLimited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Admin de plataforma: confirma el 2FA y entrega los códigos de recuperación',
    tags: ['plataforma'],
    body: mfaCodeBody,
    responses: { 200: { description: 'Tokens y códigos', schema: mfaConfirmResponse } },
  })
  async confirm(
    @Body(new ZodPipe(mfaCodeBody)) body: z.infer<typeof mfaCodeBody>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    noStore(reply);
    const result = await this.platform.confirmEnrollment(
      platformAuthOf(request),
      body.code,
      clientMeta(request),
    );
    return { ...tokenBody(result.tokens), recoveryCodes: result.recoveryCodes };
  }

  @Post('mfa/verify')
  @PlatformSelf('mfa_verify')
  @rateLimited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Admin de plataforma: segundo paso del ingreso',
    tags: ['plataforma'],
    body: mfaVerifyBody,
    responses: { 200: { description: 'Tokens', schema: tokenResponse } },
  })
  async verify(
    @Body(new ZodPipe(mfaVerifyBody)) body: z.infer<typeof mfaVerifyBody>,
    @Req() request: FastifyRequest,
  ) {
    const input = body as { code?: string; recoveryCode?: string };
    return tokenBody(
      await this.platform.verify(platformAuthOf(request), input, clientMeta(request)),
    );
  }

  @Post('mfa/step-up')
  @PlatformSelf('full')
  @rateLimited
  @HttpCode(204)
  @ApiDoc({
    summary: 'Admin de plataforma: renueva el paso reciente con un TOTP',
    tags: ['plataforma'],
    body: mfaCodeBody,
    responses: { 204: { description: 'Paso reciente registrado' } },
  })
  async stepUp(
    @Body(new ZodPipe(mfaCodeBody)) body: z.infer<typeof mfaCodeBody>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.platform.stepUp(platformAuthOf(request), body.code, clientMeta(request));
  }

  @Post('mfa/recovery-codes')
  @PlatformSelf('full')
  @rateLimited
  @HttpCode(200)
  @ApiDoc({
    summary: 'Admin de plataforma: códigos de recuperación nuevos (anulan los anteriores)',
    tags: ['plataforma'],
    body: mfaCodeBody,
    responses: { 200: { description: 'Códigos', schema: recoveryCodesResponse } },
  })
  async recoveryCodes(
    @Body(new ZodPipe(mfaCodeBody)) body: z.infer<typeof mfaCodeBody>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    noStore(reply);
    return {
      recoveryCodes: await this.platform.regenerateRecoveryCodes(
        platformAuthOf(request),
        body.code,
        clientMeta(request),
      ),
    };
  }

  @Post('logout')
  @PlatformSelf(...TOKEN_SCOPES)
  @HttpCode(204)
  @ApiDoc({
    summary: 'Admin de plataforma: cierra la sesión',
    tags: ['plataforma'],
    responses: { 204: { description: 'Sesión cerrada' } },
  })
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.platform.logout(platformAuthOf(request));
    clearRefreshCookie(reply);
  }

  @Post('logout-all')
  @PlatformSelf(...TOKEN_SCOPES)
  @HttpCode(204)
  @ApiDoc({
    summary: 'Admin de plataforma: cierra todas sus sesiones',
    tags: ['plataforma'],
    responses: { 204: { description: 'Sesiones cerradas' } },
  })
  async logoutAll(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.platform.logoutAll(platformAuthOf(request));
    clearRefreshCookie(reply);
  }

  @Get('me')
  @PlatformSelf(...TOKEN_SCOPES)
  @ApiDoc({
    summary: 'Admin de plataforma actual',
    tags: ['plataforma'],
    responses: { 200: { description: 'Cuenta y sesión', schema: platformMeResponse } },
  })
  me(@Req() request: FastifyRequest): z.infer<typeof platformMeResponse> {
    const { account, sessionId, scope } = platformAuthOf(request);
    return {
      user: {
        id: account.id,
        username: account.username,
        fullName: account.fullName,
        status: account.status,
      },
      sessionId,
      scope,
    };
  }
}
