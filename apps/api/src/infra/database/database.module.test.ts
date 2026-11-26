import { createServer, type Server, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DatabaseHealth,
  HEALTH_TIMEOUT_MS,
  POOL_CONNECT_TIMEOUT_MS,
  openApiDatabase,
} from './database.module.js';

// Una base que acepta la conexión y tarda en contestar (un checkpoint lento en una PC con disco
// lento): el chequeo de salud dice "down" a los 2 s, pero una consulta de trabajo sigue esperando.
// Antes el pool entero usaba el plazo del chequeo y el importador fallaba con 500 (demo del piloto).
describe('pool de la API', () => {
  let server: Server;
  let url: string;
  const sockets = new Set<Socket>();

  beforeAll(async () => {
    server = createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('sin puerto');
    url = `postgres://nadie@127.0.0.1:${address.port}/nada`;
  });

  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('una consulta espera la conexión más que el chequeo de salud', async () => {
    expect(POOL_CONNECT_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000);
    const connection = openApiDatabase(url);
    const query = connection.pool.query('select 1').then(
      () => 'respondió',
      () => 'falló',
    );
    const waited = HEALTH_TIMEOUT_MS + 1_500;
    const outcome = await Promise.race([
      query,
      new Promise<string>((resolve) => setTimeout(() => resolve('sigue esperando'), waited)),
    ]);
    expect(outcome).toBe('sigue esperando');
    for (const socket of sockets) socket.destroy();
    await query;
    await connection.pool.end();
  }, 20_000);

  it('el chequeo de salud responde "down" a los 2 s, sin esperar el plazo del pool', async () => {
    const connection = openApiDatabase(url);
    const health = new DatabaseHealth(connection);
    const started = Date.now();
    expect(await health.isUp()).toBe(false);
    expect(Date.now() - started).toBeLessThan(HEALTH_TIMEOUT_MS + 1_000);
    for (const socket of sockets) socket.destroy();
    await connection.pool.end().catch(() => undefined);
  }, 20_000);
});
