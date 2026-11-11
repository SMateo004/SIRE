import { vi } from 'vitest';

/** Web Locks simulados: una cola por la que pasa cada pedido, como el lock exclusivo real. */
export function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  const request = vi.fn((_name: string, work: () => Promise<unknown>) => {
    const result = tail.then(work);
    tail = result.catch(() => undefined);
    return result;
  });
  return { request };
}

// Node 24 trae Web Locks propios y jsdom no: los tests usan siempre estos.
export function installFakeLocks() {
  const locks = fakeLocks();
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
  return locks;
}

/** Simula un navegador sin Web Locks. */
export function removeFakeLocks(): void {
  Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
}
