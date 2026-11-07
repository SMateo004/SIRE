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
