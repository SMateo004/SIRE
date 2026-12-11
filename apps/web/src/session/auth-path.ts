import { getSessionKind } from './access-token';

/** Las rutas de la cuenta propia: las de plataforma y las de tienda son distintas (ADR-039). */
export function authPath(path: string): string {
  return `${getSessionKind() === 'platform' ? '/plataforma/auth' : '/auth'}${path}`;
}
