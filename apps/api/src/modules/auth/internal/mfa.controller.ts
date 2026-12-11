import { Body, Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import {
  AllowScopes,
  EMPTY_INPUT,
  NO_INPUT,
  RequirePermission,
  Self,
  ZodPipe,
} from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { AUTH_BURST_LIMIT, authOf, clientMeta } from './auth.controller.js';
import { MfaService } from './mfa.service.js';
import {
  mfaCodeBody,
  mfaConfirmResponse,
  mfaEnrollResponse,
  mfaVerifyBody,
  recoveryCodesResponse,
  tokenResponse,
  userIdParams,
} from './schemas.js';
import type { IssuedTokens } from './session.service.js';

const rateLimited = RouteConfig({ rateLimit: AUTH_BURST_LIMIT });
const FAILED = { description: 'Código incorrecto o ya usado (MFA_FAILED)' };
const THROTTLED = { description: 'Demasiados intentos (LOGIN_THROTTLED, con Retry-After)' };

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

// ADR-020 y ADR-025. Los códigos y la URI otpauth se muestran una sola vez: no-store.
@Controller('auth/mfa')
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @Post('enroll')
  @Self(NO_INPUT)
  @AllowScopes('mfa_enroll', 'full')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Inicia el enrolamiento del 2FA: devuelve la URI otpauth',
    tags: ['auth'],
    responses: {
      200: { description: 'URI otpauth para el QR', schema: mfaEnrollResponse },
      403: {
        description:
          'El 2FA ya está confirmado, falta la contraseña reciente (REAUTH_REQUIRED) o, para un ADMIN, no es la sesión del cambio de contraseña temporal (ENROLL_SESSION_REQUIRED)',
      },
    },
  })
  async enroll(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.infer<typeof mfaEnrollResponse>> {
    noStore(reply);
    return this.mfa.startEnrollment(authOf(request));
  }

  @Post('enroll/confirm')
  @Self({ body: mfaCodeBody, query: EMPTY_INPUT })
  @AllowScopes('mfa_enroll', 'full')
  @HttpCode(200)
  @rateLimited
  @ApiDoc({
    summary: 'Confirma el 2FA con un TOTP; entrega los códigos de recuperación una sola vez',
    tags: ['auth'],
    body: mfaCodeBody,
    responses: {
      200: { description: 'Token con alcance full y códigos', schema: mfaConfirmResponse },
      401: FAILED,
      403: {
        description:
          'El 2FA ya está confirmado o, para un ADMIN, no es la sesión del cambio de contraseña temporal (ENROLL_SESSION_REQUIRED)',
      },
      429: THROTTLED,
    },
  })
  async confirm(
    @Body(new ZodPipe(mfaCodeBody)) body: z.infer<typeof mfaCodeBody>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.infer<typeof mfaConfirmResponse>> {
    const { tokens, recoveryCodes } = await this.mfa.confirmEnrollment(
      authOf(request),
      body.code,
      clientMeta(request),
    );
    noStore(reply);
    return { ...tokenBody(tokens), recoveryCodes };
  }

  @Post('verify')
  @Self({ body: mfaVerifyBody, query: EMPTY_INPUT })
  @AllowScopes('mfa_verify')
  @HttpCode(200)
  @rateLimited
  @ApiDoc({
    summary: 'Desafío del login: TOTP o código de recuperación',
    tags: ['auth'],
    body: mfaVerifyBody,
    responses: {
      200: { description: 'Token con alcance full', schema: tokenResponse },
      401: FAILED,
      429: THROTTLED,
    },
  })
  async verify(
    @Body(new ZodPipe(mfaVerifyBody)) body: z.infer<typeof mfaVerifyBody>,
    @Req() request: FastifyRequest,
  ): Promise<z.infer<typeof tokenResponse>> {
    return tokenBody(await this.mfa.verify(authOf(request), body, clientMeta(request)));
  }

  @Post('step-up')
  @Self({ body: mfaCodeBody, query: EMPTY_INPUT })
  @HttpCode(204)
  @rateLimited
  @ApiDoc({
    summary: 'Paso reciente: un TOTP vigente habilita las operaciones sensibles por 5 minutos',
    tags: ['auth'],
    body: mfaCodeBody,
    responses: { 204: { description: 'Paso reciente registrado' }, 401: FAILED, 429: THROTTLED },
  })
  async stepUp(
    @Body(new ZodPipe(mfaCodeBody)) body: z.infer<typeof mfaCodeBody>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.mfa.stepUp(authOf(request), body.code, clientMeta(request));
  }

  @Post('recovery-codes')
  @Self({ body: mfaCodeBody, query: EMPTY_INPUT })
  @HttpCode(200)
  @rateLimited
  @ApiDoc({
    summary: 'Regenera los códigos de recuperación (invalida los anteriores)',
    tags: ['auth'],
    body: mfaCodeBody,
    responses: {
      200: { description: 'Códigos nuevos, una sola vez', schema: recoveryCodesResponse },
      401: FAILED,
      429: THROTTLED,
    },
  })
  async regenerate(
    @Body(new ZodPipe(mfaCodeBody)) body: z.infer<typeof mfaCodeBody>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.infer<typeof recoveryCodesResponse>> {
    const recoveryCodes = await this.mfa.regenerateRecoveryCodes(
      authOf(request),
      body.code,
      clientMeta(request),
    );
    noStore(reply);
    return { recoveryCodes };
  }
}

@Controller('users')
export class UserMfaController {
  constructor(private readonly mfa: MfaService) {}

  @Post(':id/mfa-reset')
  @RequirePermission('usuario.gestionar')
  @HttpCode(204)
  @ApiDoc({
    summary: 'Borra el 2FA de otro usuario (ADMIN, usuario.gestionar y paso reciente)',
    tags: ['users'],
    responses: {
      204: { description: '2FA borrado y sesiones del usuario revocadas' },
      403: { description: 'Sin permiso, no ADMIN o sin paso reciente (STEP_UP_REQUIRED)' },
      404: { description: 'El usuario no existe o es de otra organización' },
      409: { description: 'El actor intenta borrar su propio 2FA' },
    },
  })
  async reset(
    @Param(new ZodPipe(userIdParams)) params: z.infer<typeof userIdParams>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.mfa.resetForUser(authOf(request), params.id);
  }
}
