#!/usr/bin/env node
'use strict';

/* ============================================================
   Agent de démo Pic'Bird : termine le parcours TOUT SEUL via
   l'API des jeux (core.js) — exactement ce que ferait un agent
   connecté à la CLI (picbird.js) ou au MCP (mcp.js).

   Usage : node cli/agent-demo.js [--fresh]
   --fresh : repart d'une sauvegarde vide.

   Stratégie :
   - Catch Bird : enregistre une photo à 120 pts (record >= 100)
   - Plan de Table : plan solve -> validate pour chaque niveau
   - Parking Panic : parking auto -> drive pour les places en
     bataille/épi ; pilotage itératif (drive + état chaîné) pour
     un créneau.
   ============================================================ */

const path = require('path');
const core = require('./core');

const SAVE = process.env.PICBIRD_SAVE || path.join(core.ROOT, 'picbird-save.json');
const FRESH = process.argv.includes('--fresh');
const A = core.api;
const norm = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

function log(msg) { console.log('\n=== ' + msg + ' ==='); }
function showStatus(tag) {
  const s = A.status({ save: SAVE });
  console.log(tag + ' :');
  for (const j of s.jeux) console.log('  ' + j.title + ' — ' + (j.cleared ? 'REUSSI' : j.unlocked ? 'débloqué' : 'verrouillé') + ' — ' + j.detail);
}

// ---------- Parking Panic : pilotage itératif d'un créneau ----------
// Chaîne des appels drive avec l'état repris à chaque fois (state-in/out) :
// lire l'état -> décider d'un segment -> répéter, comme un agent au clavier.
function playCreneau(N) {
  const spot = A.parkingState({}, N).spot;
  let st = null;
  let calls = 0;
  const step = (script) => {
    calls++;
    const opts = { save: SAVE };
    if (st) opts.stateIn = st;
    const r = A.parkingDrive(opts, N, script, 1);
    st = r.simState;
    return r;
  };
  const distSpot = () => Math.hypot(spot.x - st.player.x, spot.y - st.player.y);

  // 1. avancer jusqu'au point devant la place
  let guard = 0, r = null;
  while ((st === null || st.player.x < spot.x + 85) && guard++ < 40) {
    r = step('0.4:up');
    if (r.success) return r;
  }
  // 2. s'arrêter, passer en marche arrière
  guard = 0;
  while (Math.abs(st.player.speed) > 5 && guard++ < 20) step('0.3:down');
  step('0.1:gear');
  // 3. reculer vers la place (en AR le volant est inversé : e>0 -> left)
  guard = 0;
  while (!st.success && guard++ < 60) {
    const p = st.player;
    const d = distSpot();
    if (d < 9 && Math.abs(p.speed) < 30) { r = step('0.2:hand'); if (r.success) return r; continue; }
    const capCible = norm(Math.atan2(spot.y - p.y, spot.x - p.x) + Math.PI);
    const e = norm(capCible - p.angle);
    const cmds = ['up'];
    if (e > 0.10) cmds.push('left'); else if (e < -0.10) cmds.push('right');
    if (d < 14 && Math.abs(p.speed) > 25) { step('0.15:down'); continue; }
    r = step('0.15:' + cmds.join('+'));
    if (r.success) return r;
  }
  // 4. ajustement fin en AR
  guard = 0;
  while (!st.success && guard++ < 40) {
    const p = st.player;
    if (distSpot() < 6 && Math.abs(p.speed) < 10) break;
    const capCible = norm(Math.atan2(spot.y - p.y, spot.x - p.x) + Math.PI);
    const e = norm(capCible - p.angle);
    let cmds = [];
    if (distSpot() > 6) cmds.push('up');
    if (e > 0.10) cmds.push('left'); else if (e < -0.10) cmds.push('right');
    if (Math.abs(p.speed) > 30) cmds = ['down'];
    step('0.15:' + (cmds.join('+') || ''));
  }
  // 5. redresser le cap (0 ou pi acceptés) en marche avant douce
  guard = 0;
  while (!st.success && guard++ < 40) {
    const p = st.player;
    const e0 = Math.abs(norm(p.angle)), ePi = Math.abs(norm(p.angle - Math.PI));
    const e = norm((e0 < ePi ? 0 : Math.PI) - p.angle);
    if (Math.abs(e) < 0.12 && Math.abs(p.speed) < 8) break;
    if (p.gear < 0 && Math.abs(p.speed) < 6) { step('0.1:gear'); continue; }
    const cmds = [];
    if (Math.abs(p.speed) < 25) cmds.push('up'); else cmds.push('down');
    if (e > 0.05) cmds.push('right'); else if (e < -0.05) cmds.push('left');
    step('0.15:' + cmds.join('+'));
  }
  // 6. frein à main 1.2 s : maintien dans la place -> niveau réussi
  r = step('1.2:');
  console.log('  créneau niveau ' + N + ' : success=' + r.success + ' score=' + r.score + ' s, chocs=' + r.shocks + ' (' + calls + ' appels drive)');
  return r;
}

function main() {
  if (FRESH) A.saveReset({ save: SAVE });
  log('état initial');
  showStatus('parcours');

  log('1. Catch Bird — une photo à 120 pts');
  const cb = A.catchbirdPhoto({ save: SAVE }, 120);
  console.log('  record=' + cb.best + ' pts, photos=' + cb.photos + ' -> ' + (cb.reussi ? 'REUSSI' : 'à faire'));

  log('2. Plan de Table — solve + validate des 3 niveaux');
  const levels = A.planLevels({}).niveaux.length;
  for (let n = 0; n < levels; n++) {
    const sol = A.planSolve({}, n, 1);
    const v = A.planValidate({ save: SAVE }, n, sol.placement);
    console.log('  niveau ' + n + ' (' + sol.name + ') : ambiance ' + sol.ambiance + ' % / objectif ' + sol.seuil + ' % -> ' + (v.success ? 'réussi' : 'ECHEC'));
  }

  log('3. Parking Panic — auto sur les batailles/épi, itératif sur un créneau');
  for (const n of [0, 1, 3, 4]) {
    const auto = A.parkingAuto({}, n, 1);
    if (!auto.success) { console.log('  niveau ' + n + ' : auto a échoué'); continue; }
    const r = A.parkingDrive({ save: SAVE }, n, auto.script, 1);
    console.log('  niveau ' + n + ' (' + r.name + ') : garé en ' + r.score + ' s, ' + r.shocks + ' choc(s) -> ' + (r.niveauReussi ? 'enregistré' : 'pas enregistré'));
  }
  playCreneau(2);

  log('état final');
  showStatus('parcours');
  const s = A.status({ save: SAVE });
  const allCleared = s.jeux.every((j) => j.cleared);
  console.log(allCleared ? '\nPARCOURS TERMINÉ PAR L\'AGENT.' : '\nParcours non terminé (voir ci-dessus).');
}

main();
