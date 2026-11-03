import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { PasswordHasher } from '../../infra/crypto/index.js';
import { AuthController } from './internal/auth.controller.js';
import { AuthGuard } from './internal/auth.guard.js';
import { AuthPolicyService } from './internal/auth-policy.js';
import { LOGIN_SLEEP, LoginService, realSleep } from './internal/login.service.js';
import { SessionService } from './internal/session.service.js';
import { TokenService } from './internal/token.service.js';

// ADR-005. El guard es global: ninguna ruta queda abierta sin @Public().
@Module({
  controllers: [AuthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: LOGIN_SLEEP, useValue: realSleep },
    { provide: PasswordHasher, useValue: new PasswordHasher() },
    AuthPolicyService,
    LoginService,
    SessionService,
    TokenService,
  ],
})
export class AuthModule {}
