import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { totpCode, totpStep } from '../infra/crypto/index.js';

// Lado "aplicación autenticadora" de los tests de 2FA: lee el secreto de la URI otpauth y calcula
// el TOTP como lo haría el teléfono.

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.replace(/=+$/, '')) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function secretFromUri(uri: string): Buffer {
  return base32Decode(new URL(uri).searchParams.get('secret')!);
}

// offset en pasos de 30 s respecto del actual.
export function totpNow(secret: Buffer, offset = 0): string {
  return totpCode(secret, totpStep(Date.now()) + offset);
}

export interface Enrolled {
  secret: Buffer;
  token: string;
  recoveryCodes: string[];
}

// Enrola el 2FA con un token mfa_enroll (o full) y devuelve el token full de la confirmación.
export async function enrollMfa(
  app: NestFastifyApplication,
  token: string,
  remoteAddress: string,
): Promise<Enrolled> {
  const headers = { authorization: `Bearer ${token}` };
  const enroll = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/mfa/enroll',
    remoteAddress,
    headers,
  });
  if (enroll.statusCode !== 200) throw new Error(`enroll: ${enroll.statusCode} ${enroll.body}`);
  const secret = secretFromUri(enroll.json<{ otpauthUri: string }>().otpauthUri);
  const confirm = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/mfa/enroll/confirm',
    remoteAddress,
    headers,
    payload: { code: totpNow(secret) },
  });
  if (confirm.statusCode !== 200) throw new Error(`confirm: ${confirm.statusCode} ${confirm.body}`);
  const body = confirm.json<{ accessToken: string; recoveryCodes: string[] }>();
  return { secret, token: body.accessToken, recoveryCodes: body.recoveryCodes };
}
