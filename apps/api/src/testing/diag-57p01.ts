// Solo en la rama temporal diag/57p01: registra de qué pool sale el 57P01 y qué sockets siguen abiertos
// justo antes de parar el contenedor. No se fusiona.
import type { DatabaseConnection } from '@sisrep/db';
import { appendFileSync } from 'node:fs';

type Pool = DatabaseConnection['pool'];
interface ClientWithStream {
  connection?: { stream?: { destroyed?: boolean; readyState?: string } };
}
interface Tagged {
  label: string;
  clients: Set<ClientWithStream>;
}

const OUT = process.env.DIAG_57P01_FILE ?? '/tmp/diag-57p01.log';
const tagged: Tagged[] = [];
let file = 'sin-archivo';

const write = (line: string) => appendFileSync(OUT, `DIAG57 ${line}\n`);

export function setDiagFile(name: string): void {
  file = name;
}

export function tagPool(pool: Pool, label: string): void {
  const entry: Tagged = { label, clients: new Set() };
  tagged.push(entry);
  pool.on('connect', (client) => entry.clients.add(client as unknown as ClientWithStream));
  pool.on('error', (err: Error & { code?: string }) => {
    write(`EVENT file=${file} pool=${label} code=${err.code ?? '-'} msg=${err.message}`);
  });
}

// Foto en memoria, sin E/S, para no alterar el momento en que se para el contenedor.
export function snapshotSockets(): string[] {
  return tagged.map(({ label, clients }) => {
    const all = [...clients];
    const open = all.filter((c) => c.connection?.stream && !c.connection.stream.destroyed);
    const states = open.map((c) => c.connection?.stream?.readyState ?? '?').join(',');
    return `SOCKETS file=${file} pool=${label} total=${all.length} open=${open.length} states=${states || '-'}`;
  });
}

export function writeSnapshot(lines: string[]): void {
  for (const line of lines) write(line);
  write(`CLOSED file=${file}`);
}
