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
    logger.info(
      {
        password: 'p-123',
        body: { pin: '4321', refreshToken: 'rt-abc' },
        nested: { deeper: { totpSecret: 'JBSWY3DP' } },
        req: { headers: { authorization: 'Bearer eyJ-token', cookie: 'rt=xyz' } },
      },
      'login',
    );
    const out = lines.join('');
    for (const secret of ['p-123', '4321', 'rt-abc', 'JBSWY3DP', 'eyJ-token', 'rt=xyz']) {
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
