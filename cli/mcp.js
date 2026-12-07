#!/usr/bin/env node
'use strict';

/* ============================================================
   Pic'Bird — serveur MCP (Model Context Protocol) sur stdio.

   Expose les jeux Pic'Bird comme outils MCP, en JSON-RPC 2.0 pur
   (messages JSON délimités par des newlines), sans dépendance :
     node cli/mcp.js
   puis connecter le client MCP sur ce processus (stdio).

   Outils exposés : picbird_status, picbird_save_*, picbird_plan_*,
   picbird_parking_*, picbird_catchbird_*.
   Tous acceptent un argument optionnel "save" (chemin du fichier
   de sauvegarde ; défaut ./picbird-save.json ou $PICBIRD_SAVE).
   ============================================================ */

const core = require('./core');
const fs = require('fs');
const path = require('path');

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'picbird', version: '1.0.0' };

// --- Journal d'activité MCP (visualisable avec cli/mcp-viz.js) ---
// Chaque session agent (initialize -> fin de stdin) et chaque appel
// d'outil est journalisé en JSON Lines, JAMAIS sur stdout (protocole
// JSON-RPC). Chemin : $PICBIRD_MCP_LOG, défaut <racine>/mcp-activity.jsonl,
// "off" désactive le journal.
const MCP_LOG = process.env.PICBIRD_MCP_LOG === 'off'
  ? null
  : (process.env.PICBIRD_MCP_LOG || path.join(core.ROOT, 'mcp-activity.jsonl'));

function logActivity(entry) {
  if (!MCP_LOG) return;
  try {
    fs.appendFileSync(MCP_LOG, JSON.stringify(Object.assign({ ts: new Date().toISOString() }, entry)) + '\n');
  } catch (e) { /* un log défaillant ne doit jamais casser le protocole */ }
}

// Tronque les très longues valeurs pour le journal (limite haute : les scripts
// de conduite / placements doivent rester rejouables en entier par mcp-live).
function summarizeArgs(args) {
  if (!args || typeof args !== 'object') return args;
  const out = {};
  for (const k of Object.keys(args)) {
    const v = args[k];
    out[k] = (typeof v === 'string' && v.length > 10000) ? v.slice(0, 10000) + '…' : v;
  }
  return out;
}

const SAVE_PROP = {
  save: { type: 'string', description: 'Chemin du fichier de sauvegarde (défaut: ./picbird-save.json ou $PICBIRD_SAVE)' }
};
const LEVEL_PROP = { level: { type: 'integer', description: 'Index du niveau (0-based)' } };

function tool(name, description, properties, required) {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties,
      required: required || []
    }
  };
}

const TOOLS = [
  tool('picbird_status', 'État du parcours Pic\'Bird : jeux débloqués/réussis, progression de chacun.', SAVE_PROP),
  tool('picbird_save_show', 'Contenu brut de la sauvegarde (équivalent localStorage des jeux web).', SAVE_PROP),
  tool('picbird_save_reset', 'Réinitialise toute la progression.', SAVE_PROP),
  tool('picbird_save_export', 'Exporte la sauvegarde vers un fichier (à importer dans le navigateur ou ailleurs).', Object.assign({ file: { type: 'string', description: 'Fichier destination' } }, SAVE_PROP), ['file']),
  tool('picbird_save_import', 'Importe une sauvegarde depuis un fichier (ex: export du localStorage du navigateur).', Object.assign({ file: { type: 'string', description: 'Fichier source' } }, SAVE_PROP), ['file']),

  tool('picbird_plan_levels', 'Liste les niveaux du jeu Plan de Table (invités, tables, seuil d\'ambiance).', SAVE_PROP),
  tool('picbird_plan_show', 'Détail d\'un niveau de Plan de Table : invités et relations nommées (amitié +, hostilité -).', Object.assign({}, LEVEL_PROP, SAVE_PROP), ['level']),
  tool('picbird_plan_score', 'Calcule l\'ambiance (0-100%) d\'un placement. placement = "0:0:0,1:0:1,..." (invité:table:siège) ou JSON.', Object.assign({ placement: { type: 'string', description: 'Placement, ex: "0:0:0,1:0:1,2:1:0"' } }, LEVEL_PROP, SAVE_PROP), ['level', 'placement']),
  tool('picbird_plan_solve', 'Calcule un placement optimal (recherche locale) pour un niveau de Plan de Table.', Object.assign({ seed: { type: 'integer', description: 'Graine aléatoire (déterminisme)' } }, LEVEL_PROP, SAVE_PROP), ['level']),
  tool('picbird_plan_validate', 'Valide un placement : si l\'ambiance atteint le seuil, le niveau est enregistré comme réussi dans la sauvegarde.', Object.assign({ placement: { type: 'string' } }, LEVEL_PROP, SAVE_PROP), ['level', 'placement']),

  tool('picbird_parking_levels', 'Liste les niveaux de Parking Panic (voiture, place cible, trafic).', SAVE_PROP),
  tool('picbird_parking_state', 'État initial d\'un niveau de Parking Panic : départ, place cible, obstacles, trafic, commandes.', Object.assign({}, LEVEL_PROP, SAVE_PROP), ['level']),
  tool('picbird_parking_drive', 'Simule un script de conduite sur un niveau (dt=1/60, déterministe avec seed). Si la voiture est garée 1 s dans la place cible, le niveau est enregistré comme réussi. script = "1.0:up; 0.5:up+left; 0.8:; 0.4:down; 0.2:gear; 1.2:up" (up=accélérer, down=freiner, left/right=volant, hand=frein à main, gear=AV/AR).', Object.assign({ script: { type: 'string', description: 'Script de conduite' }, seed: { type: 'integer' } }, LEVEL_PROP, SAVE_PROP), ['level', 'script']),
  tool('picbird_parking_solve', 'Cherche automatiquement un script de conduite qui gare la voiture (beam search déterministe).', Object.assign({ seed: { type: 'integer' }, beam: { type: 'integer', description: 'Taille du faisceau (défaut 14)' }, maxTime: { type: 'number', description: 'Durée max simulée en s (défaut 45)' } }, LEVEL_PROP, SAVE_PROP), ['level']),

  tool('picbird_catchbird_status', 'Record et nombre de photos de Catch Bird (objectif 100 pts).', SAVE_PROP),
  tool('picbird_catchbird_photo', 'Enregistre une photo (score en points) dans la sauvegarde Catch Bird.', Object.assign({ score: { type: 'number', description: 'Score de la photo en points' } }, SAVE_PROP), ['score']),

  tool('picbird_cuisto_info', 'Configuration de Cuisto Dingo : grille de la cuisine, recettes (étapes enchaînées), timing, commandes du script.', SAVE_PROP),
  tool('picbird_cuisto_play', 'Joue un script d\'actions sur Cuisto Dingo et renvoie l\'état final. script = "move:right; take:tomate; wait:20; interact" (move:up|down|left|right, take:<ingrédient>, interact, wait:<n>). stateIn/stateOut permettent le pilotage itératif (fichiers JSON d\'état).', Object.assign({ script: { type: 'string', description: 'Script d\'actions séparées par ;' }, seed: { type: 'integer' }, stateIn: { type: 'string', description: 'Fichier JSON d\'état en entrée' }, stateOut: { type: 'string', description: 'Fichier JSON où écrire l\'état final' } }, SAVE_PROP), ['script']),
  tool('picbird_cuisto_auto', 'Pilote automatique (bot) de Cuisto Dingo : joue jusqu\'au game over et enregistre le score. Déterministe avec seed.', Object.assign({ seed: { type: 'integer' }, maxTime: { type: 'number', description: 'Durée max simulée en s (défaut 300)' } }, SAVE_PROP)),
  tool('picbird_cuisto_score', 'Enregistre un score de partie Cuisto Dingo terminée (record, objectif 150 pts).', Object.assign({ score: { type: 'number', description: 'Score de la partie en points' } }, SAVE_PROP), ['score']),
  tool('picbird_cuisto_status', 'Record et nombre de parties de Cuisto Dingo (objectif 150 pts).', SAVE_PROP)
];

function callTool(name, args) {
  args = args || {};
  const opts = {};
  if (args.save) opts.save = args.save;
  const seed = args.seed;
  const A = core.api;
  switch (name) {
    case 'picbird_status': return A.status(opts);
    case 'picbird_save_show': return A.saveShow(opts);
    case 'picbird_save_reset': return A.saveReset(opts);
    case 'picbird_save_export': return A.saveExport(opts, args.file);
    case 'picbird_save_import': return A.saveImport(opts, args.file);
    case 'picbird_plan_levels': return A.planLevels(opts);
    case 'picbird_plan_show': return A.planShow(opts, args.level);
    case 'picbird_plan_score': return A.planScore(opts, args.level, args.placement);
    case 'picbird_plan_solve': return A.planSolve(opts, args.level, seed);
    case 'picbird_plan_validate': return A.planValidate(opts, args.level, args.placement);
    case 'picbird_parking_levels': return A.parkingLevels(opts);
    case 'picbird_parking_state': return A.parkingState(opts, args.level);
    case 'picbird_parking_drive': return A.parkingDrive(opts, args.level, args.script, seed);
    case 'picbird_parking_solve': return A.parkingSolve(opts, args.level, seed, args.beam, args.maxTime);
    case 'picbird_catchbird_status': return A.catchbirdStatus(opts);
    case 'picbird_catchbird_photo': return A.catchbirdPhoto(opts, args.score);
    case 'picbird_cuisto_info': return A.cuistoInfo(opts);
    case 'picbird_cuisto_play':
      if (args.stateIn) opts.stateIn = args.stateIn;
      if (args.stateOut) opts.stateOut = args.stateOut;
      return A.cuistoPlay(opts, args.script, seed);
    case 'picbird_cuisto_auto': return A.cuistoAuto(opts, seed, args.maxTime);
    case 'picbird_cuisto_score': return A.cuistoRecordScore(opts, args.score);
    case 'picbird_cuisto_status': return A.cuistoStatus(opts);
    default: throw new Error('Outil inconnu: ' + name);
  }
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function handle(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  if (method === 'initialize') {
    logActivity({ event: 'session_start', clientProtocol: params && params.protocolVersion, server: SERVER_INFO.name + '@' + SERVER_INFO.version });
    send({
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: 'Outils Pic\'Bird : piloter la plateforme de mini-jeux (progression, Plan de Table, Parking Panic, Catch Bird) sans navigateur. La sauvegarde se fait dans un fichier JSON (arg "save" optionnel).'
      }
    });
    return;
  }
  if (method === 'ping') { if (!isNotification) send({ jsonrpc: '2.0', id, result: {} }); return; }
  if (method === 'tools/list') {
    if (!isNotification) send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }
  if (method === 'tools/call') {
    if (isNotification) return;
    const name = params && params.name;
    const args = params && params.arguments;
    const t0 = Date.now();
    try {
      const result = callTool(name, args);
      logActivity({ event: 'call', tool: name, args: summarizeArgs(args), durationMs: Date.now() - t0, ok: true });
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: false } });
    } catch (e) {
      logActivity({ event: 'call', tool: name, args: summarizeArgs(args), durationMs: Date.now() - t0, ok: false, error: e.message });
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'Erreur: ' + e.message }], isError: true } });
    }
    return;
  }
  if (method && method.startsWith('notifications/')) return; // notifications : pas de réponse
  if (!isNotification) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Méthode inconnue: ' + method } });
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (e) { continue; }
    handle(msg);
  }
});
process.stdin.on('end', () => { logActivity({ event: 'session_end' }); process.exit(0); });
