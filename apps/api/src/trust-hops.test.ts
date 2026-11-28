import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { trustHops } from './app.js';

// PD-17: con hops:N, request.ip es la dirección que dejó el N-ésimo proxy de confianza. En Render:
// cliente → balanceador → API, con hops:1 (y hops:2 si hubiera otro proxy delante).
async function ipWith(
  trustProxy: boolean | ((address: string, hop: number) => boolean),
  xff?: string,
) {
  const app = Fastify({ trustProxy });
  app.get('/ip', (request) => ({ ip: request.ip }));
  const res = await app.inject({
    method: 'GET',
    url: '/ip',
    remoteAddress: '10.0.0.5',
    headers: xff ? { 'x-forwarded-for': xff } : {},
  });
  await app.close();
  return res.json<{ ip: string }>().ip;
}

describe('TRUST_PROXY=hops:N', () => {
  it('toma la dirección que agregó el último proxy de confianza', async () => {
    // El cliente mandó un X-Forwarded-For inventado (9.9.9.9); el balanceador agregó al cliente real.
    const chain = '9.9.9.9, 1.1.1.1, 2.2.2.2';
    expect(await ipWith(trustHops(2), chain)).toBe('1.1.1.1');
    expect(await ipWith(trustHops(1), chain)).toBe('2.2.2.2');
  });

  it('sin cabecera, la del socket', async () => {
    expect(await ipWith(trustHops(2))).toBe('10.0.0.5');
  });

  it('sin confianza, el X-Forwarded-For no cuenta', async () => {
    expect(await ipWith(false, '1.1.1.1')).toBe('10.0.0.5');
  });
});
