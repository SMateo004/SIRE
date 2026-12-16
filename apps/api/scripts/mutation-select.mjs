// Qué mutaciones corre scripts/mutations.mjs. Aparte para poder probarlo sin aplicar mutaciones.
//
//   node scripts/mutations.mjs                      todas
//   node scripts/mutations.mjs A-M01 B-M5           solo esas
//   node scripts/mutations.mjs --suite=int-sales    las de integración que se juzgan primero con esa suite
//   node scripts/mutations.mjs --list-integration-suites
//                                                   las suites de integración que usa alguna mutación (JSON)
//
// --suite es para el job nocturno (PD-22): cada mutación de integración cae en un solo job, el de la
// primera suite de integración de su lista, aunque se juzgue con varias.

/** La primera suite de integración con la que se juzga la mutación, o null si no usa ninguna. */
export function firstIntegrationSuite(mutation, suites) {
  return mutation.suites.find((name) => suites[name]?.integration) ?? null;
}

export function integrationSuitesInUse(mutations, suites) {
  return [
    ...new Set(mutations.map((m) => firstIntegrationSuite(m, suites)).filter(Boolean)),
  ].sort();
}

/**
 * Lee los argumentos. `list` pide solo la lista de suites; si no, `chosen` son las mutaciones a
 * correr. Un ID o una suite que no existen son un error: el job nocturno no debe pasar en vacío.
 */
export function parseSelection(argv, mutations, suites) {
  if (argv.includes('--list-integration-suites')) {
    return { list: integrationSuitesInUse(mutations, suites) };
  }
  const suiteArg = argv.find((arg) => arg.startsWith('--suite='));
  if (suiteArg) {
    const name = suiteArg.slice('--suite='.length);
    if (!suites[name]?.integration) throw new Error(`No hay una suite de integración "${name}".`);
    const chosen = mutations.filter((m) => firstIntegrationSuite(m, suites) === name);
    if (chosen.length === 0) throw new Error(`Ninguna mutación se juzga primero con "${name}".`);
    return { chosen };
  }
  const ids = argv.filter((arg) => !arg.startsWith('--'));
  const unknown = ids.filter((id) => !mutations.some((m) => m.id === id));
  if (unknown.length > 0) throw new Error(`Mutaciones que no existen: ${unknown.join(', ')}.`);
  return { chosen: mutations.filter((m) => ids.length === 0 || ids.includes(m.id)) };
}
