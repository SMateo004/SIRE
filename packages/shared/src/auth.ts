// Alcance del access token (ADR-005 §1). full es una sesión completa; el resto solo habilita las
// rutas que lo declaran: cambiar la contraseña (0B.4), enrolar 2FA (0B.5) o verificarlo (0B.5).
export const TOKEN_SCOPES = ['full', 'password_change', 'mfa_enroll', 'mfa_verify'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

// Mensaje único de un login rechazado: no distingue usuario inexistente, contraseña incorrecta,
// cuenta desactivada ni bloqueada (ADR-005 §1).
export const LOGIN_FAILED_MESSAGE =
  'Usuario o contraseña incorrectos, o la cuenta está bloqueada temporalmente.';
