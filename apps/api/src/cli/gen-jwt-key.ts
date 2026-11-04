import { generateKeyPairSync, randomBytes } from 'node:crypto';

// Uso: pnpm gen:jwt-key. Imprime las líneas para .env con un par ES256 nuevo (ADR-005 §2).
// Para rotar: la pública anterior pasa a JWT_PREVIOUS_PUBLIC_KEY con su kid durante 10 minutos o más.

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const base64 = (pem: string) => Buffer.from(pem, 'utf8').toString('base64');
const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const kid = `k${date}-${randomBytes(3).toString('hex')}`;

console.log(
  [
    '# Llave de firma de los access tokens. Secreta: nunca al repositorio.',
    `JWT_KEY_ID=${kid}`,
    `JWT_PRIVATE_KEY=${base64(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())}`,
    '# Pública (solo para rotar: va en JWT_PREVIOUS_PUBLIC_KEY cuando esta deje de firmar).',
    `# JWT_PUBLIC_KEY=${base64(publicKey.export({ type: 'spki', format: 'pem' }).toString())}`,
  ].join('\n'),
);
