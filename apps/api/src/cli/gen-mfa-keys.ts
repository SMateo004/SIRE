import { randomBytes } from 'node:crypto';

// Uso: pnpm gen:mfa-keys. Imprime las líneas para .env con las dos llaves del 2FA (ADR-020 §3,
// ADR-025 §1): una cifra los secretos TOTP y la otra calcula el HMAC de los códigos de recuperación.
// Son independientes: nunca la misma llave para las dos.

const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const id = (prefix: string) => `${prefix}${date}-${randomBytes(3).toString('hex')}`;
const key = () => randomBytes(32).toString('base64');

console.log(
  [
    '# Llaves del 2FA. Secretas: nunca al repositorio. Si se pierde la de cifrado, todos deben',
    '# enrolar de nuevo; si se pierde la de HMAC, los códigos de recuperación dejan de servir.',
    `MFA_ENCRYPTION_KEY_ID=${id('e')}`,
    `MFA_ENCRYPTION_KEY=${key()}`,
    `MFA_RECOVERY_HMAC_KEY_ID=${id('h')}`,
    `MFA_RECOVERY_HMAC_KEY=${key()}`,
  ].join('\n'),
);
