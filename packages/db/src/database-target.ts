// Los comandos de servidor dicen a qué base van a escribir antes de conectar, y un host que no se
// puede afirmar como local exige una confirmación propia.

export interface DatabaseTarget {
  host: string;
  database: string;
  isLocal: boolean;
}

export class HostConfirmationError extends Error {
  override readonly name = 'HostConfirmationError';
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

// Sigue las reglas de pg: `?host=` reemplaza al host de la URL y la base sale siempre de la ruta. Lo
// que no se puede afirmar como local (sin host, socket, un nombre de servicio) cuenta como no local.
// No resuelve nombres ni lee la contraseña.
export function databaseTarget(databaseUrl: string): DatabaseTarget {
  const url = new URL(databaseUrl);
  const fromUrl = decodeURIComponent(url.hostname.replace(/^\[(.+)\]$/, '$1'));
  const host = (url.searchParams.get('host') || fromUrl).toLowerCase();
  return {
    host: host || '(sin host)',
    database: decodeURI(url.pathname.slice(1)) || '(sin base)',
    isLocal: LOCAL_HOSTS.has(host),
  };
}

// Se llama antes de abrir la conexión: sin confirmación, no se conecta.
export function announceDatabaseTarget(
  databaseUrl: string,
  confirmHost: boolean,
  write: (text: string) => void,
): void {
  const target = databaseTarget(databaseUrl);
  write(`Destino: host ${target.host}, base ${target.database}.\n`);
  if (!target.isLocal && !confirmHost) {
    throw new HostConfirmationError(
      `El host "${target.host}" no es local: repite con --confirm-host. No se conectó ni se escribió nada.`,
    );
  }
}

/**
 * La URL del mismo servidor y base, con otro usuario y contraseña. En Render solo existe la URL del
 * administrador de la base: las de app_owner y app_rw se arman con esto (PD-18). Conserva el host,
 * el puerto, la base y los parámetros (sslmode).
 */
export function roleDatabaseUrl(adminUrl: string, role: string, password: string): string {
  const url = new URL(adminUrl);
  url.username = encodeURIComponent(role);
  url.password = encodeURIComponent(password);
  return url.toString();
}
