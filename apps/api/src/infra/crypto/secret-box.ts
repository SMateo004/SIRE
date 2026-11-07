import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

// Llave de 32 bytes con su id, para poder rotarla: lo cifrado o calculado lleva el id de la llave
// que se usó, y durante una rotación se acepta también la anterior.
export interface KeyRing {
  current: { id: string; key: Buffer };
  previous?: { id: string; key: Buffer } | undefined;
}

function keyById(ring: KeyRing, id: string): Buffer | undefined {
  if (ring.current.id === id) return ring.current.key;
  return ring.previous?.id === id ? ring.previous.key : undefined;
}

// ADR-020 §3: el secreto TOTP se guarda cifrado con AES-256-GCM.
// Formato: [largo del id (1 byte)][id][iv (12)][tag (16)][texto cifrado].
export function sealSecret(ring: KeyRing, plaintext: Buffer): Buffer {
  const id = Buffer.from(ring.current.id, 'utf8');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', ring.current.key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from([id.length]), id, iv, cipher.getAuthTag(), encrypted]);
}

// Lanza si la llave no está en el anillo o si el contenido fue alterado (GCM lo detecta).
export function openSecret(ring: KeyRing, sealed: Buffer): Buffer {
  const idLength = sealed[0]!;
  const id = sealed.subarray(1, 1 + idLength).toString('utf8');
  const key = keyById(ring, id);
  if (!key) throw new Error('El secreto se cifró con una llave que ya no está configurada');
  const iv = sealed.subarray(1 + idLength, 13 + idLength);
  const tag = sealed.subarray(13 + idLength, 29 + idLength);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(sealed.subarray(29 + idLength)), decipher.final()]);
}

// ADR-025 §1: HMAC-SHA256 con la llave indicada (los códigos de recuperación).
export function keyedHash(key: Buffer, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

export function keyFor(ring: KeyRing, id: string): Buffer | undefined {
  return keyById(ring, id);
}
