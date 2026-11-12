import { createHmac } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const step = () => Math.floor(Date.now() / 30_000);

/** TOTP de RFC 6238 (SHA-1, 6 dígitos, 30 s) a partir de la clave en base32 que muestra la app. */
export function totp(base32Key: string, at = step()): string {
  const bits = [...base32Key.replace(/[\s=]/g, '')]
    .map((char) => BASE32.indexOf(char).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(at));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[19]! & 15;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

let lastUsed = 0;

/** Un TOTP de un paso que todavía no se usó: la API rechaza repetir un paso. */
export async function freshTotp(base32Key: string): Promise<string> {
  while (step() <= lastUsed) await new Promise((resolve) => setTimeout(resolve, 1000));
  lastUsed = step();
  return totp(base32Key, lastUsed);
}
