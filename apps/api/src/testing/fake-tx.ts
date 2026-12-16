// Transacción falsa para tests sin base: toda cadena de Drizzle (tx.select().from().where()…,
// tx.insert().values().returning()) devuelve la misma cadena, y al esperarla entrega el siguiente
// resultado de la cola (o [] si no queda). Solo sirve para probar el orden de las llamadas.
type Chain = ((...args: unknown[]) => Chain) & PromiseLike<unknown[]>;

export function fakeTx(results: unknown[][] = []): Chain {
  const queue = [...results];
  const chain: Chain = new Proxy((() => chain) as unknown as Chain, {
    get(_target, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown[]) => unknown, reject: (e: unknown) => unknown) =>
          Promise.resolve(queue.shift() ?? []).then(resolve, reject);
      }
      return () => chain;
    },
    apply: () => chain,
  });
  return chain;
}
