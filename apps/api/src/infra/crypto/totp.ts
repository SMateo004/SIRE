import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// ADR-020 §1: TOTP según RFC 6238 (HMAC-SHA1, pasos de 30 s), implementado con node:crypto y
// validado con los vectores del Apéndice B. El MVP usa 6 dígitos y tolerancia de ±1 paso.

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW = 1;
// 20 bytes = 160 bits, el tamaño de HMAC-SHA1 (ADR-020 §3).
export const TOTP_SECRET_BYTES = 20;

export function generateTotpSecret(): Buffer {
  return randomBytes(TOTP_SECRET_BYTES);
}

export function totpStep(atMs: number, stepSeconds = TOTP_STEP_SECONDS): number {
  return Math.floor(atMs / 1000 / stepSeconds);
}

// HOTP (RFC 4226) sobre el paso: HMAC del contador de 8 bytes, truncamiento dinámico y módulo.
export function totpCode(secret: Buffer, step: number, digits = TOTP_DIGITS): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary =
    ((mac[offset]! & 0x7f) << 24) |
    (mac[offset + 1]! << 16) |
    (mac[offset + 2]! << 8) |
    mac[offset + 3]!;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

// Devuelve el paso que coincide dentro de la ventana, o null. Rechaza un paso igual o anterior al
// último aceptado (ADR-020 §2, contra la reutilización). Compara en tiempo constante.
export function verifyTotp(
  secret: Buffer,
  code: string,
  atMs: number,
  lastUsedStep: number | null,
  window = TOTP_WINDOW,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = totpStep(atMs);
  let matched: number | null = null;
  for (let offset = -window; offset <= window; offset++) {
    const step = current + offset;
    const expected = Buffer.from(totpCode(secret, step));
    // Se recorren todos los pasos de la ventana, coincida o no, para no filtrar cuál coincidió.
    if (timingSafeEqual(expected, Buffer.from(code)) && matched === null) matched = step;
  }
  if (matched === null) return null;
  if (lastUsedStep !== null && matched <= lastUsedStep) return null;
  return matched;
}

// Base32 (RFC 4648, sin relleno): el formato del secreto en la URI otpauth://.
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(data: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function otpauthUri(secret: Buffer, account: string, issuer = 'SIS REP'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret: base32Encode(secret),
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
