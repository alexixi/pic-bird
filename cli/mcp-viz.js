#!/usr/bin/env node
'use strict';

/* ============================================================
   mcp-viz.js — génère une page HTML autonome (zéro dépendance)
   qui visualise l'activité MCP journalisée par cli/mcp.js :
   timeline des appels d'outils picbird_* par session agent,
   répartition par outil/jeu, erreurs, durée, tableau détaillé.

   Usage : node cli/mcp-viz.js [activity.jsonl] [-o mcp-viz.html]
   Défaut : lit <racine>/mcp-activity.jsonl, écrit <racine>/mcp-viz.html
   ============================================================ */

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
let logFile = path.join(root, 'mcp-activity.jsonl');
let outFile = path.join(root, 'mcp-viz.html');
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '-o') outFile = path.resolve(argv[++i]);
  else logFile = path.resolve(argv[i]);
}

const entries = [];
try {
  for (const line of fs.readFileSync(logFile, 'utf8').split('\n')) {
    const l = line.trim();
    if (!l) continue;
    try { entries.push(JSON.parse(l)); } catch (e) { /* ligne illisible : ignorée */ }
  }
} catch (e) {
  console.error('Impossible de lire ' + logFile + ' : ' + e.message);
  console.error('Astuce : faites jouer un agent via MCP (node cli/mcp.js) pour remplir le journal.');
  process.exit(1);
}

// </script> ne doit jamais apparaître dans les données embarquées
const dataJson = JSON.stringify(entries).replace(/</g, '\\u003c');

const HTML = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pic'Bird — activité MCP des agents</title>
<style>
  :root {
    --bg: #0f1420; --panel: #171e2e; --panel2: #1e2740; --text: #e5e9f2; --dim: #8b94ab;
    --status: #6b7280; --catchbird: #f59e0b; --plan: #3b82f6; --parking: #10b981; --cuisto: #8b5cf6;
    --err: #ef4444; --line: #2a3450;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 -apple-system, "Segoe UI", Roboto, sans-serif; padding: 24px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 28px 0 10px; color: var(--dim); text-transform: uppercase; letter-spacing: .06em; }
  .sub { color: var(--dim); font-size: 12px; margin-bottom: 18px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 16px 0 4px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; }
  .card .n { font-size: 24px; font-weight: 700; }
  .card .l { color: var(--dim); font-size: 12px; }
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; margin-top: 10px; }
  .piste { position: relative; height: 34px; background: var(--panel2); border-radius: 7px; margin: 8px 0; }
  .piste .lbl { position: absolute; left: -8px; top: -22px; font-size: 11px; color: var(--dim); white-space: nowrap; }
  .piste-wrap { position: relative; padding-top: 22px; }
  .bar { position: absolute; top: 6px; height: 22px; border-radius: 5px; min-width: 5px; cursor: default; }
  .bar.err { background: var(--err) !important; }
  .dot { position: absolute; top: 12px; width: 8px; height: 8px; border-radius: 50%; background: var(--dim); transform: translateX(-4px); }
  .axis { display: flex; justify-content: space-between; color: var(--dim); font-size: 11px; margin-top: 2px; }
  .legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--dim); margin-top: 8px; }
  .legend .sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; }
  .outil { display: flex; align-items: center; gap: 8px; margin: 5px 0; font-size: 12px; }
  .outil .nom { width: 220px; font-family: ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .outil .rail { flex: 1; height: 14px; background: var(--panel2); border-radius: 4px; overflow: hidden; }
  .outil .fill { height: 100%; }
  .outil .cnt { width: 70px; text-align: right; color: var(--dim); }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--dim); font-weight: 600; position: sticky; top: 0; background: var(--panel); }
  td.tool { font-family: ui-monospace, monospace; white-space: nowrap; }
  td.args { font-family: ui-monospace, monospace; color: var(--dim); max-width: 420px; word-break: break-all; }
  .ok { color: #34d399; } .ko { color: var(--err); font-weight: 600; }
  .tbl-wrap { max-height: 420px; overflow: auto; }
  input[type=search] { background: var(--panel2); color: var(--text); border: 1px solid var(--line); border-radius: 8px; padding: 7px 10px; width: 260px; font-size: 13px; }
  .vide { color: var(--dim); padding: 20px; text-align: center; }
</style>
</head>
<body>
<h1>🐦 Pic'Bird — activité des agents par MCP</h1>
<div class="sub">Source : <code>/*__SOURCE__*/</code> · généré le <span id="gen"></span> · chaque barre = un appel d'outil <code>picbird_*</code> reçu par <code>cli/mcp.js</code> (une piste = une session agent, du <code>initialize</code> à la déconnexion).</div>

<div class="cards" id="cards"></div>

<h2>Timeline des sessions</h2>
<div class="panel" id="timeline"></div>
<div class="legend" id="legend"></div>

<h2>Appels par outil</h2>
<div class="panel" id="outils"></div>

<h2>Détail des appels <input type="search" id="filtre" placeholder="filtrer (outil, arg, erreur…)"></h2>
<div class="panel tbl-wrap"><table id="tbl">
  <thead><tr><th>Heure</th><th>Session</th><th>Outil</th><th>Durée</th><th>Statut</th><th>Arguments</th></tr></thead>
  <tbody></tbody>
</table></div>

<script>
const DATA = /*__DATA__*/;
const FAMILLES = [
  ['catchbird', '#f59e0b', 'Catch Bird'],
  ['plan', '#3b82f6', 'Plan de Table'],
  ['parking', '#10b981', 'Parking Panic'],
  ['cuisto', '#8b5cf6', 'Cuisto Dingo'],
  ['save', '#6b7280', 'Sauvegarde'],
  ['status', '#6b7280', 'Statut']
];
function fam(tool) {
  for (const f of FAMILLES) if (('picbird_' + f[0]) === tool || tool.indexOf('picbird_' + f[0]) === 0) return f;
  return ['autre', '#9ca3af', 'Autre'];
}
function color(tool, err) { return err ? '#ef4444' : fam(tool)[1]; }
function t(e) { return new Date(e.ts).getTime(); }
function fmtH(ts) { const d = new Date(ts); return d.toLocaleTimeString('fr-FR', { hour12: false }); }
function fmtDur(ms) { return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(2) + ' s'; }

// Regroupe les événements en sessions (session_start ... session_end)
const sessions = [];
let cur = null;
for (const e of DATA) {
  if (e.event === 'session_start') { cur = { start: e, calls: [], end: null }; sessions.push(cur); }
  else if (e.event === 'call') { if (!cur) { cur = { start: null, calls: [], end: null }; sessions.push(cur); } cur.calls.push(e); }
  else if (e.event === 'session_end') { if (cur) cur.end = e; cur = null; }
}
if (cur) sessions.push(cur);
const allCalls = [];
for (const s of sessions) for (const c of s.calls) allCalls.push(c);
const t0 = Math.min.apply(null, DATA.map(t).concat([Date.now()]));
const t1 = Math.max.apply(null, DATA.map(t).concat([t0 + 1]));
const span = Math.max(t1 - t0, 1);

// --- Cartes de stats ---
const nbErr = allCalls.filter((c) => !c.ok).length;
const totalMs = allCalls.reduce((a, c) => a + (c.durationMs || 0), 0);
const cards = [
  [sessions.length, 'session(s) agent'],
  [allCalls.length, "appel(s) d'outil"],
  [nbErr, 'erreur(s)'],
  [fmtDur(totalMs), 'temps cumulé'],
  [fmtH(t0) + ' → ' + fmtH(t1), 'plage horaire']
];
document.getElementById('cards').innerHTML = cards.map(function (c) {
  return '<div class="card"><div class="n">' + c[0] + '</div><div class="l">' + c[1] + '</div></div>';
}).join('');
document.getElementById('gen').textContent = new Date().toLocaleString('fr-FR');

// --- Timeline ---
const tl = document.getElementById('timeline');
if (!sessions.length) {
  tl.innerHTML = '<div class="vide">Aucune activité MCP journalisée pour le moment.<br>Faites jouer un agent via <code>node cli/mcp.js</code> (le journal se remplit tout seul), puis régénérez : <code>node cli/mcp-viz.js</code></div>';
} else {
  let h = '';
  sessions.forEach(function (s, i) {
    const st = s.start ? t(s.start) : (s.calls.length ? t(s.calls[0]) : t0);
    h += '<div class="piste-wrap"><div class="piste">';
    h += '<span class="dot" style="left:' + ((st - t0) / span * 100) + '%" title="connexion agent"></span>';
    for (const c of s.calls) {
      const left = (t(c) - t0) / span * 100;
      const w = Math.max((c.durationMs || 1) / span * 100, 0.5);
      const argsTxt = c.args ? JSON.stringify(c.args) : '';
      h += '<div class="bar' + (c.ok ? '' : ' err') + '" style="left:' + left + '%;width:' + w + '%;background:' + color(c.tool, !c.ok) + '" title="' +
        fmtH(c.ts) + ' — ' + c.tool + '\\n' + fmtDur(c.durationMs || 0) + (c.ok ? ' — OK' : ' — ERREUR: ' + (c.error || '')) +
        (argsTxt ? '\\n' + argsTxt : '') + '"></div>';
    }
    h += '</div><div class="lbl">session ' + (i + 1) + ' · ' + fmtH(st) + ' · ' + s.calls.length + ' appel(s)</div></div>';
  });
  h += '<div class="axis"><span>' + fmtH(t0) + '</span><span>' + fmtH(t1) + '</span></div>';
  tl.innerHTML = h;
}
document.getElementById('legend').innerHTML = FAMILLES.map(function (f) {
  return '<span><span class="sw" style="background:' + f[1] + '"></span>' + f[2] + '</span>';
}).join('') + '<span><span class="sw" style="background:#ef4444"></span>erreur</span>';

// --- Répartition par outil ---
const parOutil = {};
for (const c of allCalls) { const k = c.tool || '(inconnu)'; parOutil[k] = (parOutil[k] || 0) + 1; }
const maxCnt = Math.max.apply(null, Object.values(parOutil).concat([1]));
document.getElementById('outils').innerHTML = Object.keys(parOutil).sort(function (a, b) { return parOutil[b] - parOutil[a]; }).map(function (k) {
  return '<div class="outil"><span class="nom" title="' + k + '">' + k + '</span>' +
    '<span class="rail"><span class="fill" style="width:' + (parOutil[k] / maxCnt * 100) + '%;background:' + fam(k)[1] + '"></span></span>' +
    '<span class="cnt">' + parOutil[k] + '</span></div>';
}).join('') || '<div class="vide">Aucun appel d&apos;outil.</div>';

// --- Tableau détaillé ---
const tbody = document.querySelector('#tbl tbody');
function ligne(c, si) {
  const argsTxt = c.args ? JSON.stringify(c.args) : '';
  return '<tr><td>' + fmtH(c.ts) + '</td><td>' + si + '</td><td class="tool" style="color:' + color(c.tool, !c.ok) + '">' + (c.tool || '?') + '</td><td>' +
    fmtDur(c.durationMs || 0) + '</td><td class="' + (c.ok ? 'ok' : 'ko') + '">' + (c.ok ? 'OK' : 'ERREUR') + (c.ok ? '' : ' — ' + (c.error || '')) + '</td><td class="args">' + argsTxt + '</td></tr>';
}
function renderTbl(filtre) {
  const f = (filtre || '').toLowerCase();
  let h = '';
  sessions.forEach(function (s, i) {
    for (const c of s.calls) {
      const hay = (c.tool + ' ' + (c.error || '') + ' ' + (c.args ? JSON.stringify(c.args) : '')).toLowerCase();
      if (f && hay.indexOf(f) < 0) return;
      h += ligne(c, 'S' + (i + 1));
    }
  });
  tbody.innerHTML = h || '<tr><td colspan="6" class="vide">Aucun appel ne correspond au filtre.</td></tr>';
}
renderTbl('');
document.getElementById('filtre').addEventListener('input', function (ev) { renderTbl(ev.target.value); });
</script>
</body>
</html>
`;

const html = HTML
  .replace('/*__DATA__*/', () => dataJson)
  .replace('/*__SOURCE__*/', () => logFile.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
fs.writeFileSync(outFile, html);

const calls = entries.filter((e) => e.event === 'call');
const sessions = entries.filter((e) => e.event === 'session_start');
console.log('Visualisation générée : ' + outFile);
console.log('  source : ' + logFile + ' (' + entries.length + ' événements, ' + sessions.length + ' session(s), ' + calls.length + ' appel(s) d\'outil)');
