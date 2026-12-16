import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { PasswordHasher } from '../../infra/crypto/index.js';
import { PermissionGuard } from '../access/index.js';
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
import { PlatformAuthController } from './internal/platform-auth.controller.js';
import { PlatformAuthService } from './internal/platform-auth.service.js';
import { PlatformSessionService } from './internal/platform-session.service.js';
import { SessionService } from './internal/session.service.js';
import { TokenService } from './internal/token.service.js';
import { UserPasswordController } from './internal/user-password.controller.js';
import { RolesAdminController, UsersAdminController } from './internal/users-admin.controller.js';
import { UsersAdminService } from './internal/users-admin.service.js';

// ADR-005 y ADR-006. Los guards son globales: ninguna ruta queda abierta sin declarar su acceso.
@Module({
  controllers: [
    AuthController,
    MfaController,
    UserPasswordController,
    UserMfaController,
    UsersAdminController,
    RolesAdminController,
    PlatformAuthController,
  ],
  providers: [
    // En este orden: el de permisos lee la sesión que deja el de autenticación.
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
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
    UsersAdminService,
    PlatformAuthService,
    PlatformSessionService,
  ],
  // Los usa el módulo platform: usuarios de una tienda y sesión de soporte (ADR-039).
  exports: [UsersAdminService, SessionService, PasswordHasher],
})
export class AuthModule {}
