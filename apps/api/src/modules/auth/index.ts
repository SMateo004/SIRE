// API pública del módulo (ADR-001): otros módulos importan solo desde aquí.
export { AuthModule } from './auth.module.js';
export { DEFAULT_AUTH_POLICY, readAuthPolicy } from './internal/auth-policy.js';
export { LOGIN_ATTEMPT_REASONS } from './internal/login.service.js';
export {
  AdminInvariantError,
  applyPasswordReset,
  assertAdminCanLogIn,
} from './internal/password.service.js';
export { MFA_ATTEMPT_REASONS } from './internal/mfa-attempts.js';
export { clearMfa } from './internal/mfa.service.js';
export { REFRESH_COOKIE } from './internal/refresh-token.js';
export {
  ACCESS_TOKEN_TTL_SECONDS,
  TOKEN_AUDIENCE,
  TOKEN_ISSUER,
} from './internal/token.service.js';
export { SessionService } from './internal/session.service.js';
export { type UserActor, UsersAdminService } from './internal/users-admin.service.js';
export {
  assignRoleBody,
  createdUserResponse,
  createUserBody,
  deactivateBody,
  optionsResponse,
  unassignRoleBody,
  usersResponse,
  userView,
} from './internal/users-admin.schemas.js';
export { passwordResetResponse } from './internal/schemas.js';
export { AUTH_BURST_LIMIT, clientMeta } from './internal/auth.controller.js';
export { platformAuthOf } from './internal/platform-auth.controller.js';
