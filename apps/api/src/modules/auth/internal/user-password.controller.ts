import { Body, Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { RequirePermission, ZodPipe } from '../../../infra/http/index.js';
import { ApiDoc } from '../../../infra/openapi/index.js';
import { authOf, clientMeta } from './auth.controller.js';
import { PasswordService } from './password.service.js';
import { passwordResetBody, passwordResetParams, passwordResetResponse } from './schemas.js';

// ADR-024 §5. Vive en el módulo auth porque comparte el servicio de contraseñas; los demás
// endpoints de usuarios llegan con el HITO 3.
@Controller('users')
export class UserPasswordController {
  constructor(private readonly passwords: PasswordService) {}

  @Post(':id/password-reset')
  @RequirePermission('usuario.gestionar')
  @HttpCode(200)
  @ApiDoc({
    summary: 'Resetea la contraseña de otro usuario (ADMIN, usuario.gestionar y paso reciente)',
    tags: ['users'],
    body: passwordResetBody,
    responses: {
      200: {
        description: 'Contraseña temporal, que se muestra una sola vez (Cache-Control: no-store)',
        schema: passwordResetResponse,
      },
      401: { description: 'La contraseña del actor es incorrecta' },
      403: { description: 'Sin permiso, no ADMIN o sin paso reciente (STEP_UP_REQUIRED)' },
      404: { description: 'El usuario no existe o es de otra organización' },
      409: { description: 'El actor intenta resetearse a sí mismo' },
    },
  })
  async reset(
    @Param(new ZodPipe(passwordResetParams)) params: z.infer<typeof passwordResetParams>,
    @Body(new ZodPipe(passwordResetBody)) body: z.infer<typeof passwordResetBody>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.infer<typeof passwordResetResponse>> {
    const result = await this.passwords.resetPassword(
      authOf(request),
      params.id,
      body.actorPassword,
      clientMeta(request),
    );
    void reply.header('cache-control', 'no-store');
    return {
      temporaryPassword: result.temporaryPassword,
      expiresAt: result.expiresAt.toISOString(),
    };
  }
}
