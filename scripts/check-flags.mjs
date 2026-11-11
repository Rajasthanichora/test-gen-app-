// Self-check for the flag rules — run: node scripts/check-flags.mjs
// Transpiles lib/utils.ts in memory (typescript is already a devDependency), no build output.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function load(rel) {
  const src = readFileSync(join(root, rel), 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const module = { exports: {} };
  const fn = new Function('exports', 'require', 'module', js);
  fn(module.exports, (id) => (id.startsWith('./') ? load(`lib/${id.slice(2)}.ts`) : require(id)), module);
  return module.exports;
}

const { normalizeFlag, isSettableFlag, FLAG_COLORS } = load('lib/utils.ts');

let failed = 0;
const eq = (actual, expected, label) => {
  const ok = Object.is(actual, expected);
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  →  ${JSON.stringify(actual)}${ok ? '' : ` (want ${JSON.stringify(expected)})`}`);
};

// n8n gives us these → exact colours
eq(normalizeFlag('red'), 'red', 'red stays red');
eq(normalizeFlag('Blue'), 'blue', 'case-insensitive');
eq(normalizeFlag('NEW'), 'green', 'case-insensitive green');

// Sheet shorthand some n8n exports use
eq(normalizeFlag('important'), 'red', 'alias important → red');
eq(normalizeFlag('normal'), 'blue', 'alias normal → blue');
eq(normalizeFlag('new'), 'green', 'alias new → green');

// No flag = bug = gray, never silently blue
eq(normalizeFlag(''), 'gray', 'empty → gray');
eq(normalizeFlag(undefined), 'gray', 'missing → gray');
eq(normalizeFlag('nonsense'), 'gray', 'unknown → gray');
eq(normalizeFlag(null), 'gray', 'null → gray');

// gray is the bug marker — never a user choice
eq(isSettableFlag('red'), true, 'red settable');
eq(isSettableFlag('blue'), true, 'blue settable');
eq(isSettableFlag('green'), true, 'green settable');
eq(isSettableFlag('gray'), false, 'gray NOT settable');
eq(isSettableFlag(undefined), false, 'undefined NOT settable');

// every normalizeFlag result must be a known colour (filter/containers depend on it)
for (const input of ['red', 'blue', 'green', 'gray', 'RED', 'x', '', '2', 'default']) {
  eq(FLAG_COLORS.includes(normalizeFlag(input)), true, `normalizeFlag("${input}") ∈ FLAG_COLORS`);
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll flag checks passed');
process.exit(failed ? 1 : 0);
