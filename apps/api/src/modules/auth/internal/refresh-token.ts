import type { FastifyReply } from 'fastify';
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

const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: REFRESH_COOKIE_PATH,
} as const;

export function setRefreshCookie(reply: FastifyReply, token: string): void {
  void reply.setCookie(REFRESH_COOKIE, token, COOKIE_OPTIONS);
}

export function clearRefreshCookie(reply: FastifyReply): void {
  void reply.clearCookie(REFRESH_COOKIE, COOKIE_OPTIONS);
}
