import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

// PD-19: con WEB_ROOT, la API sirve también la web compilada (apps/web/dist): un solo origen, así la
// cookie __Secure- de la sesión y el chequeo de origen de /auth funcionan sin CORS ni proxy. En
// Render la API es el único servicio público. En docker-compose sigue sirviéndola Caddy.

export class WebRootError extends Error {
  override readonly name = 'WebRootError';
}

/** Archivos con hash en el nombre (Vite los deja en assets/): se pueden guardar un año. */
const IMMUTABLE = 'public, max-age=31536000, immutable';
const NO_CACHE = 'no-cache';

const isApiPath = (url: string) => /^\/(api|health)(\/|\?|$)/.test(url);

export async function serveWebApp(fastify: FastifyInstance, root: string): Promise<void> {
  const absolute = resolve(root);
  if (!existsSync(join(absolute, 'index.html'))) {
    throw new WebRootError(
      `WEB_ROOT no tiene index.html (${absolute}). Compila la web (pnpm --filter @sisrep/web build).`,
    );
  }
  await fastify.register(fastifyStatic, {
    root: absolute,
    // Una ruta por archivo existente al arrancar: nada fuera de la carpeta es alcanzable, y lo que no
    // es un archivo cae en la ruta de la SPA de abajo.
    wildcard: false,
    index: false,
    setHeaders: (reply, path) => {
      void reply.header(
        'cache-control',
        path.includes(`${sep}assets${sep}`) ? IMMUTABLE : NO_CACHE,
      );
    },
  });
  // El resto de los GET (y HEAD) son rutas de la web: index.html, y el enrutador de la SPA decide.
  // /api y /health nunca: una ruta de la API que no existe sigue siendo un 404 de la API.
  fastify.get('/*', (request, reply) => {
    if (isApiPath(request.url)) return reply.callNotFound();
    return reply.header('cache-control', NO_CACHE).sendFile('index.html');
  });
}
