import { SignJWT } from 'jose';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { pino } from 'pino';
import { beforeAll, describe, expect, it } from 'vitest';
import { testAppConfig } from '../../../testing/app-config.js';
import { delaySecondsFor } from './auth-policy.js';
import { type AccessClaims, TOKEN_AUDIENCE, TOKEN_ISSUER, TokenService } from './token.service.js';

const pem = (key: KeyObject, type: 'pkcs8' | 'spki') =>
  key.export({ type, format: 'pem' }).toString();
const newPair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

const claims: AccessClaims = {
  sub: '019a2b00-0000-7000-8000-000000000301',
  org: '019a2b00-0000-7000-8000-000000000001',
  sid: '019a2b00-0000-7000-8000-0000000009a1',
  branch: null,
  pv: 1,
  scope: 'full',
};

// Arma un token con la librería, saltando el servicio: así se prueban tokens que el servicio nunca
// emitiría.
function forge(
  key: KeyObject | Uint8Array,
  header: { alg: string; kid?: string },
  options: { exp?: string | number; iss?: string; aud?: string } = {},
) {
  return new SignJWT({ org: claims.org, sid: claims.sid, branch: null, pv: 1, scope: 'full' })
    .setProtectedHeader(header)
    .setSubject(claims.sub)
    .setIssuer(options.iss ?? TOKEN_ISSUER)
    .setAudience(options.aud ?? TOKEN_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(options.exp ?? '10m')
    .sign(key);
}

describe('TokenService (ADR-005 §2)', () => {
  const current = newPair();
  const previous = newPair();
  let service: TokenService;

  beforeAll(() => {
    service = new TokenService(
      testAppConfig({
        auth: {
          allowEphemeralKey: false,
          signingKey: { kid: 'k2', privateKeyPem: pem(current.privateKey, 'pkcs8') },
          previousKey: { kid: 'k1', publicKeyPem: pem(previous.publicKey, 'spki') },
          allowedOrigins: [],
        },
      }),
      pino({ level: 'silent' }),
    );
    service.onModuleInit();
  });

  it('firma y verifica un token propio, con kid y 10 minutos de vida', async () => {
    const token = await service.sign(claims);
    const header = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()) as {
      alg: string;
      kid: string;
    };
    expect(header).toMatchObject({ alg: 'ES256', kid: 'k2' });
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as {
      exp: number;
      iat: number;
    };
    expect(payload.exp - payload.iat).toBe(600);
    await expect(service.verify(token)).resolves.toEqual(claims);
  });

  it('acepta un token firmado con la llave anterior (rotación)', async () => {
    const token = await forge(previous.privateKey, { alg: 'ES256', kid: 'k1' });
    await expect(service.verify(token)).resolves.toEqual(claims);
  });

  it('rechaza alg "none"', async () => {
    const head = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT', kid: 'k2' })).toString(
      'base64url',
    );
    const body = Buffer.from(
      JSON.stringify({
        ...claims,
        iss: TOKEN_ISSUER,
        aud: TOKEN_AUDIENCE,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 600,
      }),
    ).toString('base64url');
    await expect(service.verify(`${head}.${body}.`)).resolves.toBeNull();
  });

  it('rechaza HS256 firmado con la llave pública como secreto (confusión de algoritmo)', async () => {
    const secret = new TextEncoder().encode(pem(current.publicKey, 'spki'));
    const token = await forge(secret, { alg: 'HS256', kid: 'k2' });
    await expect(service.verify(token)).resolves.toBeNull();
  });

  it('rechaza una firma alterada', async () => {
    const token = await service.sign(claims);
    const [h, p, s] = token.split('.');
    const flipped = `${s!.slice(0, -2)}${s!.endsWith('AA') ? 'BB' : 'AA'}`;
    await expect(service.verify(`${h}.${p}.${flipped}`)).resolves.toBeNull();
    // Mismo encabezado y firma, otro contenido.
    const tampered = Buffer.from(JSON.stringify({ ...claims, scope: 'full', pv: 99 })).toString(
      'base64url',
    );
    await expect(service.verify(`${h}.${tampered}.${s}`)).resolves.toBeNull();
  });

  it('rechaza un kid desconocido o ausente, aunque la firma sea válida para otra llave', async () => {
    const stranger = newPair();
    await expect(
      service.verify(await forge(stranger.privateKey, { alg: 'ES256', kid: 'otro' })),
    ).resolves.toBeNull();
    await expect(
      service.verify(await forge(current.privateKey, { alg: 'ES256' })),
    ).resolves.toBeNull();
  });

  it('rechaza un token vencido', async () => {
    const expired = await forge(
      current.privateKey,
      { alg: 'ES256', kid: 'k2' },
      {
        exp: Math.floor(Date.now() / 1000) - 5,
      },
    );
    await expect(service.verify(expired)).resolves.toBeNull();
  });

  it('rechaza otro emisor u otra audiencia', async () => {
    await expect(
      service.verify(await forge(current.privateKey, { alg: 'ES256', kid: 'k2' }, { iss: 'x' })),
    ).resolves.toBeNull();
    await expect(
      service.verify(await forge(current.privateKey, { alg: 'ES256', kid: 'k2' }, { aud: 'x' })),
    ).resolves.toBeNull();
  });

  it('rechaza basura', async () => {
    for (const token of ['', 'a.b.c', 'no-es-un-jwt']) {
      await expect(service.verify(token)).resolves.toBeNull();
    }
  });

  it('sin llave y sin permiso de llave efímera no arranca (segunda barrera)', () => {
    const base = testAppConfig();
    for (const nodeEnv of ['production', 'development'] as const) {
      const service = new TokenService(
        testAppConfig({ nodeEnv, auth: { ...base.auth, allowEphemeralKey: false } }),
        pino({ level: 'silent' }),
      );
      expect(() => service.onModuleInit()).toThrow(/development o test/);
    }
  });
});

describe('retraso progresivo (ADR-005 §4)', () => {
  it('es 0 hasta el umbral y luego 1, 2, 4… segundos con tope', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => delaySecondsFor(n, 3, 30))).toEqual([
      0, 0, 0, 1, 2, 4, 8, 16, 30, 30,
    ]);
    // Umbral por IP: alto, para que una sucursal detrás de una sola IP no espere por un vendedor.
    expect(delaySecondsFor(49, 50, 30)).toBe(0);
    expect(delaySecondsFor(50, 50, 30)).toBe(1);
  });
});
