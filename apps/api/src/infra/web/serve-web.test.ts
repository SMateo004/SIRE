import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveWebApp, WebRootError } from './serve-web.js';

// PD-19: en Render la API sirve también la web, con un solo origen. La SPA, sus archivos con hash y
// la vuelta a index.html para las rutas de la web; /api y /health no caen nunca en la web.
describe('la API sirve la web', () => {
  let root: string;
  let app: FastifyInstance;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'sisrep-web-'));
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>SIS REP</title>');
    writeFileSync(join(root, 'assets', 'index-a1b2c3.js'), 'console.log(1)');
    writeFileSync(join(root, 'favicon.svg'), '<svg/>');
    writeFileSync(join(tmpdir(), 'fuera-de-la-web.txt'), 'secreto');
    app = Fastify();
    // Una ruta de la API, como las que registra NestJS.
    app.get('/api/v1/ping', () => ({ ok: true }));
    await serveWebApp(app, root);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  const get = (url: string, method: 'GET' | 'POST' | 'HEAD' = 'GET') => app.inject({ method, url });

  it('la raíz y cualquier ruta de la web devuelven index.html, sin caché', async () => {
    for (const url of ['/', '/venta', '/cotizacion?id=1', '/una/ruta/que/no/existe']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['content-type'], url).toMatch(/^text\/html/);
      expect(res.body, url).toContain('<title>SIS REP</title>');
      expect(res.headers['cache-control'], url).toBe('no-cache');
    }
  });

  it('los archivos con hash se guardan un año; los demás, sin caché', async () => {
    const js = await get('/assets/index-a1b2c3.js');
    expect(js.statusCode).toBe(200);
    expect(js.headers['content-type']).toMatch(/javascript/);
    expect(js.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const icon = await get('/favicon.svg');
    expect(icon.statusCode).toBe(200);
    expect(icon.headers['cache-control']).toBe('no-cache');
  });

  it('la API y la salud nunca caen en la web: una ruta que no existe es 404', async () => {
    expect((await get('/api/v1/ping')).json()).toEqual({ ok: true });
    for (const url of ['/api/v1/no-existe', '/api', '/health/otra']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(404);
      expect(res.body, url).not.toContain('<title>SIS REP</title>');
    }
  });

  it('no sale de la carpeta de la web, ni con rutas relativas ni codificadas', async () => {
    for (const url of [
      '/../fuera-de-la-web.txt',
      '/%2e%2e/fuera-de-la-web.txt',
      '/assets/../../fuera-de-la-web.txt',
    ]) {
      const res = await get(url);
      expect(res.body, url).not.toContain('secreto');
    }
  });

  it('solo GET y HEAD: un POST a una ruta de la web es 404', async () => {
    expect((await get('/venta', 'POST')).statusCode).toBe(404);
    expect((await get('/venta', 'HEAD')).statusCode).toBe(200);
  });

  it('sin index.html en la carpeta, no arranca', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'sisrep-vacia-'));
    await expect(serveWebApp(Fastify(), empty)).rejects.toThrow(WebRootError);
    rmSync(empty, { recursive: true, force: true });
  });
});
