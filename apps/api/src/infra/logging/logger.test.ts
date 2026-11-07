import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';

function captureLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { logger: createLogger({ logLevel: 'info' }, stream), lines };
}

describe('logger (SEC-10)', () => {
  it('redacta credenciales en el primer nivel y anidadas', () => {
    const { logger, lines } = captureLogger();
    // Valores generados en cada corrida: ninguna credencial queda escrita en el test.
    const v = (bytes = 9) => randomBytes(bytes).toString('base64url');
    const password = v();
    const pin = String(randomBytes(2).readUInt16BE() % 10_000).padStart(4, '0');
    const refreshToken = v(24);
    const totpSecret = v(20);
    const bearer = v(32);
    const cookie = `rt=${v(24)}`;
    logger.info(
      {
        password,
        body: { pin, refreshToken },
        nested: { deeper: { totpSecret } },
        req: { headers: { authorization: `Bearer ${bearer}`, cookie } },
      },
      'login',
    );
    const out = lines.join('');
    for (const secret of [password, `"${pin}"`, refreshToken, totpSecret, bearer, cookie]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[REDACTED]');
  });

  it('escribe JSON con nivel, mensaje y servicio', () => {
    const { logger, lines } = captureLogger();
    logger.info('hola');
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: 30, msg: 'hola', service: 'api' });
  });
});
