import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { PasswordHasher } from '../../infra/crypto/index.js';
import { AuthController } from './internal/auth.controller.js';
import { AuthGuard } from './internal/auth.guard.js';
import { AuthPolicyService } from './internal/auth-policy.js';
import { AttemptClock, CredentialAttempts } from './internal/credential-attempts.js';
import { LoginService } from './internal/login.service.js';
import { MfaController, UserMfaController } from './internal/mfa.controller.js';
import { MfaAttempts } from './internal/mfa-attempts.js';
import { MfaKeys, MfaService } from './internal/mfa.service.js';
import { PasswordPolicy } from './internal/password-policy.js';
import { PasswordService } from './internal/password.service.js';
import { SessionService } from './internal/session.service.js';
import { TokenService } from './internal/token.service.js';
import { UserPasswordController } from './internal/user-password.controller.js';

// ADR-005. El guard es global: ninguna ruta queda abierta sin @Public().
@Module({
  controllers: [AuthController, MfaController, UserPasswordController, UserMfaController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: PasswordHasher, useValue: new PasswordHasher() },
    AuthPolicyService,
    AttemptClock,
    CredentialAttempts,
    // Con fábrica: su constructor recibe la ruta de la lista, que Nest no sabría inyectar.
    { provide: PasswordPolicy, useFactory: () => new PasswordPolicy() },
    PasswordService,
    LoginService,
    MfaAttempts,
    MfaKeys,
    MfaService,
    SessionService,
    TokenService,
  ],
})
export class AuthModule {}
