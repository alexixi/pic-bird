'use strict';

/* Helpers communs aux tests : charge les moteurs des jeux dans un
   contexte vm Node (comme cli/core.js), et utilitaires de fichiers
   temporaires. */

const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');

const core = require(path.join(__dirname, 'core.js'));

const loadPlan = (opts) => core.loadPlan(opts || {});
const loadParking = (opts) => core.loadParking(opts || {});
const loadCuisto = (opts) => core.loadContext(
  ['cuisto-dingo/levels.js', 'cuisto-dingo/engine.js'],
  Object.assign({
    expose: [
      'CUISTO_GRID', 'CUISTO_RECIPES', 'CUISTO_INGREDIENTS', 'CUISTO_KEYMAP',
      'CUISTO_TIMING', 'createCuisto', 'cuistoParseGrid', 'cuistoCellAt',
      'cuistoIsWall', 'cuistoAdjacentStation'
    ]
  }, opts || {})
);

// Exécute une expression dans un contexte vm chargé (pour appeler des
// fonctions internes comme obbCorners, satCollide, canPark, etc.)
function runIn(ctx, expr) {
  return vm.runInContext(expr, ctx);
}

// Crée un chemin de fichier temporaire unique ; à nettoyer avec cleanupTmp
function tmpFile(prefix) {
  return path.join(os.tmpdir(), `picbird-test-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
}

function cleanupTmp(...files) {
  for (const f of files) { try { fs.unlinkSync(f); } catch (e) {} }
}

module.exports = { core, loadPlan, loadParking, loadCuisto, runIn, tmpFile, cleanupTmp };
