import { createHash, randomBytes } from 'node:crypto';

// ADR-005 §2: refresh opaco de 256 bits. En la base solo queda su SHA-256.
export const REFRESH_COOKIE = '__Secure-sisrep_rt';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashRefreshToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
