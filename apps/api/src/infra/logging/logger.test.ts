import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, serializeError } from './logger.js';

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

  it('redacta la contraseña temporal y la del administrador que la entrega', () => {
    const { logger, lines } = captureLogger();
    const temporary = randomBytes(12).toString('base64url');
    const actor = randomBytes(12).toString('base64url');
    logger.info({ temporaryPassword: temporary, body: { actorPassword: actor } }, 'alta');
    logger.info({ result: { user: { id: 'u' }, temporaryPassword: temporary } }, 'respuesta');
    const out = lines.join('');
    expect(out).not.toContain(temporary);
    expect(out).not.toContain(actor);
  });

  it('escribe JSON con nivel, mensaje y servicio', () => {
    const { logger, lines } = captureLogger();
    logger.info('hola');
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: 30, msg: 'hola', service: 'api' });
  });

  it('redacta costos y márgenes, en el primer nivel y anidados', () => {
    const { logger, lines } = captureLogger();
    // Cifras distintas en cada corrida, con formato de dinero.
    const money = () => (1000 + (randomBytes(3).readUIntBE(0, 3) % 90000) / 100).toFixed(2);
    const [unit, real, avg, margin, total] = [money(), money(), money(), money(), money()];
    logger.info(
      {
        unitCost: unit,
        item: { realUnitCost: real, averageCost: avg },
        purchase: { items: { totalCost: total }, margin },
      },
      'compra',
    );
    const out = lines.join('');
    for (const value of [unit, real, avg, margin, total]) expect(out).not.toContain(value);
  });

  it('un error de la base no escribe los valores de la fila que falló', () => {
    const { logger, lines } = captureLogger();
    const secretCost = '4321.57';
    const error = Object.assign(new Error('new row violates check constraint'), {
      code: '23514',
      detail: `Failing row contains (${secretCost})`,
      where: `valor ${secretCost}`,
      parameters: [secretCost],
    });
    logger.error({ err: error }, 'Error interno');
    const out = lines.join('');
    expect(out).toContain('check constraint');
    expect(out).not.toContain(secretCost);
    expect(serializeError(error)).not.toHaveProperty('detail');
  });
});
