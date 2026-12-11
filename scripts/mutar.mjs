// Mutación completa de un archivo (OLEADA 5): genera TODOS los mutantes de operadores del archivo con el
// compilador de TypeScript, corre los tests indicados contra cada uno y anota cuáles sobreviven.
//
//   node scripts/mutar.mjs --file apps/web/src/screens/cash/CashScreen.tsx --cwd apps/web \
//        --tests "src/screens/cash/CashScreen.test.tsx" --out E:/tmp-mvp/mut/cash.jsonl [--cfg vitest.int.config.ts]
//
// Mutaciones: comparaciones (< <= > >= === !== == !=), lógicos (&& ||), aritméticos (+ - * /), negación `!x`,
// true/false, literales numéricos (n → n+1) y la condición de cada `if` (→ false). No toca comentarios,
// tipos ni imports. Restaura el archivo siempre (también con Ctrl+C). Se puede reanudar: salta los ids ya
// escritos en --out. Un mutante «muere» si los tests fallan o se pasan de tiempo; «sobrevive» si pasan.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc),
      [],
    ),
);
const file = path.resolve(args.file);
const cwd = path.resolve(args.cwd);
const tests = (args.tests ?? '').split(/\s+/).filter(Boolean);
const out = args.out;
const cfg = args.cfg;
const timeoutMs = Number(args.timeout ?? 240_000);
const from = Number(args.from ?? 0);
const to = Number(args.to ?? Infinity);
// --ids 3,7,9: solo esos mutantes (para repetir los sobrevivientes de una corrida anterior).
// --pre "comando": se corre en --prebase (por defecto --cwd) antes de los tests de cada mutante; sirve para
// compilar un paquete que los tests importan desde dist (p. ej. packages/shared).
const pre = args.pre;
let only = args.ids ? new Set(args.ids.split(',').map(Number)) : null;
// --kinds op,if,not,bool,num: solo esos tipos. --sample N --seed S: N mutantes elegidos al azar (reproducible);
// sirve en servicios grandes donde cada mutante cuesta un minuto de pruebas de integración. --count: solo cuenta.
const kinds = args.kinds ? new Set(args.kinds.split(',')) : null;
if (!args.file || !args.cwd || (!tests.length && args.count === undefined) || !out) {
  console.error('Uso: --file --cwd --tests "a b" --out archivo.jsonl [--cfg vitest.int.config.ts]');
  process.exit(2);
}

const original = fs.readFileSync(file, 'utf8');
const restore = () => fs.writeFileSync(file, original);
process.on('SIGINT', () => {
  restore();
  process.exit(130);
});
process.on('exit', restore);

const K = ts.SyntaxKind;
const SWAP = new Map([
  [K.EqualsEqualsEqualsToken, '!=='],
  [K.ExclamationEqualsEqualsToken, '==='],
  [K.EqualsEqualsToken, '!='],
  [K.ExclamationEqualsToken, '=='],
  [K.LessThanToken, '<='],
  [K.LessThanEqualsToken, '<'],
  [K.GreaterThanToken, '>='],
  [K.GreaterThanEqualsToken, '>'],
  [K.AmpersandAmpersandToken, '||'],
  [K.BarBarToken, '&&'],
  [K.PlusToken, '-'],
  [K.MinusToken, '+'],
  [K.AsteriskToken, '/'],
  [K.SlashToken, '*'],
]);

const source = ts.createSourceFile(
  file,
  original,
  ts.ScriptTarget.Latest,
  true,
  file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
);
const mutants = [];
const lineOf = (pos) => source.getLineAndCharacterOfPosition(pos).line + 1;
const add = (start, end, text, kind) =>
  mutants.push({ start, end, text, kind, line: lineOf(start) });

function inType(node) {
  for (let n = node; n; n = n.parent) {
    if (
      ts.isTypeNode(n) ||
      ts.isInterfaceDeclaration(n) ||
      ts.isTypeAliasDeclaration(n) ||
      ts.isImportDeclaration(n)
    )
      return true;
  }
  return false;
}
function visit(node) {
  if (inType(node)) return;
  if (ts.isBinaryExpression(node) && SWAP.has(node.operatorToken.kind)) {
    // `+` entre textos (plantillas, concatenación) no es lógica de dinero: se muta igual, el test decide.
    add(
      node.operatorToken.getStart(source),
      node.operatorToken.end,
      SWAP.get(node.operatorToken.kind),
      'op',
    );
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === K.ExclamationToken) {
    add(node.getStart(source), node.operand.getStart(source), '', 'not');
  }
  if (node.kind === K.TrueKeyword) add(node.getStart(source), node.end, 'false', 'bool');
  if (node.kind === K.FalseKeyword) add(node.getStart(source), node.end, 'true', 'bool');
  if (ts.isNumericLiteral(node) && !ts.isPropertyAssignment(node.parent)) {
    const n = Number(node.text);
    if (Number.isFinite(n)) add(node.getStart(source), node.end, String(n + 1), 'num');
  }
  if (ts.isIfStatement(node)) {
    add(node.expression.getStart(source), node.expression.end, 'false', 'if');
  }
  ts.forEachChild(node, visit);
}
visit(source);

// Quita los duplicados exactos (misma posición y mismo texto).
const seen = new Set();
const unique = mutants.filter((m) => {
  const k = `${m.start}:${m.end}:${m.text}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});
unique.sort((a, b) => a.start - b.start);
unique.forEach((m, i) => (m.id = i));

if (kinds || args.sample) {
  let pool = unique.filter((m) => !kinds || kinds.has(m.kind)).map((m) => m.id);
  if (args.sample) {
    let seed = Number(args.seed ?? 1) >>> 0;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    pool = pool.slice(0, Number(args.sample));
  }
  const chosen = new Set(pool);
  only = only ? new Set([...only].filter((id) => chosen.has(id))) : chosen;
}
if (args.count !== undefined) {
  const byKind = {};
  for (const m of unique) byKind[m.kind] = (byKind[m.kind] ?? 0) + 1;
  console.log(`${path.basename(file)}: ${unique.length} mutantes`, JSON.stringify(byKind));
  process.exit(0);
}
const done = new Set();
if (fs.existsSync(out)) {
  for (const line of fs.readFileSync(out, 'utf8').split('\n').filter(Boolean))
    done.add(JSON.parse(line).id);
}
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
console.log(
  `${path.relative(process.cwd(), file)}: ${unique.length} mutantes, ${done.size} ya hechos`,
);

// Antes de mutar nada, los tests tienen que pasar sin mutantes: si no, todos «morirían» por una causa ajena.
const baseline = spawnSync(
  'npx',
  ['vitest', 'run', '--pool=forks', '--maxWorkers=1', ...(cfg ? ['--config', cfg] : []), ...tests],
  { cwd, shell: true, encoding: 'utf8', timeout: timeoutMs * 2 },
);
if (baseline.status !== 0) {
  console.error(
    'Los tests NO pasan sin mutantes; no se muta nada. ' + (baseline.stdout ?? '').slice(-1500),
  );
  process.exit(3);
}
const base = [
  'vitest',
  'run',
  '--bail',
  '1',
  '--pool=forks',
  '--maxWorkers=1',
  ...(cfg ? ['--config', cfg] : []),
];
for (const m of unique) {
  if (done.has(m.id) || m.id < from || m.id > to || (only && !only.has(m.id))) continue;
  const mutated = original.slice(0, m.start) + m.text + original.slice(m.end);
  fs.writeFileSync(file, mutated);
  const started = Date.now();
  if (pre)
    spawnSync(pre, {
      cwd: path.resolve(args.prebase ?? args.cwd),
      shell: true,
      encoding: 'utf8',
      timeout: timeoutMs,
    });
  const run = spawnSync('npx', [...base, ...tests], {
    cwd,
    shell: true,
    encoding: 'utf8',
    timeout: timeoutMs,
  });
  const status =
    run.error || run.status === null ? 'timeout' : run.status === 0 ? 'survived' : 'killed';
  restore();
  const snippet = original.slice(m.start, m.end) || '(quitada)';
  const row = {
    id: m.id,
    line: m.line,
    kind: m.kind,
    from: snippet.slice(0, 40),
    to: m.text,
    status,
    secs: Math.round((Date.now() - started) / 1000),
  };
  fs.appendFileSync(out, JSON.stringify(row) + '\n');
  console.log(
    `${m.id}/${unique.length - 1} L${m.line} ${m.kind} ${row.from} → ${m.text || '(vacío)'}: ${status} (${row.secs}s)`,
  );
}
