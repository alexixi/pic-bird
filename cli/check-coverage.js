'use strict';

/* ============================================================
   check-coverage.js — lance les tests avec couverture V8 et
   échoue (exit 1) si un seuil n'est pas atteint.

   Usage :  node cli/check-coverage.js [--lines N] [--branches N] [--functions N]
   Défaut : lines 80, branches 75, functions 80 (pourcentages, 0-100).

   Utilise le rapport TAP de `node --test --experimental-test-coverage`
   (Node >= 22) : la ligne "# all files" contient les totaux.
   ============================================================ */

const { spawnSync } = require('child_process');
const path = require('path');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i >= 0 && process.argv[i + 1]) return parseFloat(process.argv[i + 1]);
  return def;
}

const MIN_LINES = arg('lines', 80);
const MIN_BRANCHES = arg('branches', 75);
const MIN_FUNCTIONS = arg('functions', 80);

const root = path.resolve(__dirname, '..');
const res = spawnSync(
  process.execPath,
  ['--test', '--experimental-test-coverage'],
  { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
);

const out = (res.stdout || '') + (res.stderr || '');

// Affiche la sortie des tests + le rapport de couverture
process.stdout.write(out);

if (res.status !== 0) {
  console.error('\n[check-coverage] ÉCHEC : les tests ont échoué (exit ' + res.status + ').');
  process.exit(1);
}

// Parse la ligne "# all files |  84.04 |  82.60 |  86.26 | ..."
const m = out.match(/^#\s*all files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|/m);
if (!m) {
  console.error('\n[check-coverage] ÉCHEC : rapport de couverture introuvable.');
  process.exit(1);
}
const lines = parseFloat(m[1]);
const branches = parseFloat(m[2]);
const functions = parseFloat(m[3]);

console.log('\n[check-coverage] Couverture globale : ' +
  `lignes ${lines}% (min ${MIN_LINES}%), ` +
  `branches ${branches}% (min ${MIN_BRANCHES}%), ` +
  `fonctions ${functions}% (min ${MIN_FUNCTIONS}%).`);

let ok = true;
if (lines < MIN_LINES) { console.error(`[check-coverage] ❌ lignes ${lines}% < ${MIN_LINES}%`); ok = false; }
if (branches < MIN_BRANCHES) { console.error(`[check-coverage] ❌ branches ${branches}% < ${MIN_BRANCHES}%`); ok = false; }
if (functions < MIN_FUNCTIONS) { console.error(`[check-coverage] ❌ fonctions ${functions}% < ${MIN_FUNCTIONS}%`); ok = false; }

if (!ok) {
  console.error('[check-coverage] ÉCHEC : couverture insuffisante.');
  process.exit(1);
}
console.log('[check-coverage] ✅ Seuils atteints.');
