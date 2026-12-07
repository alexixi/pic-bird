'use strict';

/* ============================================================
   Pic'Bird — core partagé CLI (picbird.js) et serveur MCP (mcp.js).

   Charge les vrais moteurs des jeux web dans un contexte vm Node
   (sans navigateur) : localStorage est émulé par la sauvegarde
   fichier, Math.random est seedable pour des simulations
   déterministes. Aucune dépendance externe (Node >= 18).
   ============================================================ */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'js');

const SAVE_KEYS = {
  'catch-bird': 'picbird.catchBird',
  'plan-de-table': 'picbird.planDeTable',
  'parking-panic': 'picbird.parkingPanic',
  'cuisto-dingo': 'picbird.cuistoDingo'
};
const CATCH_BIRD_SEUIL = 100;
const PARKING_NEED_DONE = 5;
const CUISTO_SEUIL = 150; // score à battre en mode infini pour réussir Cuisto Dingo

// ---------- Sauvegarde fichier (équivalent du localStorage web) ----------
function defaultSavePath() {
  return process.env.PICBIRD_SAVE || path.join(ROOT, 'picbird-save.json');
}

function loadStore(savePath) {
  const p = savePath || defaultSavePath();
  try {
    const o = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (o && typeof o === 'object' && !Array.isArray(o)) return o;
    return {};
  } catch (e) { return {}; }
}

function writeStore(store, savePath) {
  const p = savePath || defaultSavePath();
  fs.writeFileSync(p, JSON.stringify(store, null, 2) + '\n');
}

function readKey(store, key) {
  try { return store[key] ? JSON.parse(store[key]) : null; }
  catch (e) { return null; }
}

function writeKey(store, key, obj) {
  store[key] = JSON.stringify(obj);
}

// ---------- Chargeur vm des moteurs des jeux ----------
function makeLocalStorage(initial) {
  const store = Object.assign({}, initial || {});
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  };
}

function seededRandom(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Charge des fichiers <script> du jeu dans un contexte vm isolé.
// opts: { store, seed } — store = contenu de sauvegarde (clé -> string JSON).
function loadContext(files, opts) {
  opts = opts || {};
  const sandbox = {};
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.console = console;
  sandbox.Date = Date;
  sandbox.localStorage = makeLocalStorage(opts.store);
  const M = Object.create(Math);
  M.random = seededRandom(opts.seed == null ? 1 : opts.seed);
  sandbox.Math = M;
  vm.createContext(sandbox);
  for (const rel of files) {
    const file = path.isAbsolute(rel) ? rel : path.join(SRC, rel);
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  }
  // les "const" des scripts restent dans le scope lexical global du contexte :
  // on les recopie explicitement sur le sandbox pour les lire depuis Node
  for (const name of opts.expose || []) {
    sandbox[name] = vm.runInContext('(' + name + ')', sandbox);
  }
  return sandbox;
}

const loadPlan = (opts) => loadContext(['plan-de-table/levels.js', 'plan-de-table/scoring.js'], Object.assign({ expose: ['PLAN_LEVELS', 'planComputeScore', 'planValidatePlacement'] }, opts));
const loadParking = (opts) => loadContext(['parking-panic/levels.js', 'parking-panic/engine.js', 'parking-panic/traffic.js', 'parking-panic/sim.js', path.join(__dirname, 'solve-in-context.js')], Object.assign({ expose: ['PARKING_LEVELS', 'CAR_SPECS', 'createSim'] }, opts));
const loadProgression = (opts) => loadContext(['plan-de-table/levels.js', 'parking-panic/levels.js', 'progression.js'], opts);
const loadCuisto = (opts) => loadContext(['cuisto-dingo/levels.js', 'cuisto-dingo/engine.js'], Object.assign({ expose: ['CUISTO_GRID', 'CUISTO_RECIPES', 'CUISTO_INGREDIENTS', 'CUISTO_KEYMAP', 'CUISTO_TIMING', 'createCuisto', 'cuistoBotAction', 'cuistoItemName', 'cuistoLevelAt', 'cuistoRecipesAt', 'cuistoSpawnAt', 'cuistoPatienceAt', 'cuistoOrderSizeAt'] }, opts));

// ---------- Progression du parcours (hub) ----------
function status(opts) {
  opts = opts || {};
  const store = loadStore(opts.save);
  const ctx = loadProgression({ store });
  const etats = ctx.Progression.parcours();
  return {
    savePath: opts.save || defaultSavePath(),
    jeux: etats.map((s) => ({
      id: s.game.id,
      title: s.game.title,
      tagline: s.game.tagline,
      unlocked: s.unlocked,
      cleared: s.cleared,
      ratio: Math.round((s.ratio || 0) * 100) / 100,
      detail: s.detail
    }))
  };
}

// ---------- Sauvegarde ----------
function saveShow(opts) {
  opts = opts || {};
  const store = loadStore(opts.save);
  const out = {};
  for (const id of Object.keys(SAVE_KEYS)) out[id] = readKey(store, SAVE_KEYS[id]);
  return { savePath: opts.save || defaultSavePath(), saves: out };
}

function saveReset(opts) {
  opts = opts || {};
  const store = loadStore(opts.save);
  for (const k of Object.values(SAVE_KEYS)) delete store[k];
  writeStore(store, opts.save);
  return { ok: true, savePath: opts.save || defaultSavePath() };
}

function saveExport(opts, file) {
  opts = opts || {};
  const store = loadStore(opts.save);
  fs.writeFileSync(file, JSON.stringify(store, null, 2) + '\n');
  return { ok: true, exported: file, keys: Object.keys(store) };
}

function saveImport(opts, file) {
  opts = opts || {};
  const imported = JSON.parse(fs.readFileSync(file, 'utf8'));
  const store = loadStore(opts.save);
  for (const k of Object.keys(imported)) store[k] = String(imported[k]);
  writeStore(store, opts.save);
  return { ok: true, imported: file, keys: Object.keys(imported) };
}

// ---------- Plan de Table ----------
function planLevels(opts) {
  const ctx = loadPlan(opts);
  return {
    niveaux: ctx.PLAN_LEVELS.map((lv, i) => ({
      index: i, name: lv.name, desc: lv.desc,
      tables: lv.tables, seats: lv.seats, seuil: lv.seuil,
      guests: lv.guests.slice()
    }))
  };
}

function planShow(opts, i) {
  const ctx = loadPlan(opts);
  const lv = ctx.PLAN_LEVELS[i];
  if (!lv) throw new Error('Niveau inconnu: ' + i + ' (0..' + (ctx.PLAN_LEVELS.length - 1) + ')');
  return {
    index: i, name: lv.name, desc: lv.desc,
    tables: lv.tables, seats: lv.seats, seuil: lv.seuil,
    guests: lv.guests.slice(),
    relations: lv.relations.map((r) => ({ a: lv.guests[r.a], b: lv.guests[r.b], aIdx: r.a, bIdx: r.b, v: r.v }))
  };
}

// Accepte "0:0:0,1:0:1,..." (invité:table:siège) ou du JSON
function parsePlacement(level, raw) {
  const placement = level.guests.map(() => null);
  if (raw == null || String(raw).trim() === '') {
    throw new Error('placement requis, ex: "0:0:0,1:0:1,2:0:2,..." (invité:table:siège) ou JSON');
  }
  raw = String(raw).trim();
  if (raw.startsWith('{') || raw.startsWith('[')) {
    const obj = JSON.parse(raw);
    if (Array.isArray(obj)) {
      for (const e of obj) placement[+e.guest] = { table: +e.table, seat: +e.seat };
    } else {
      for (const k of Object.keys(obj)) placement[+k] = { table: +obj[k].table, seat: +obj[k].seat };
    }
  } else {
    for (const part of raw.split(/[,;\s]+/)) {
      if (!part) continue;
      const m = part.split(':');
      if (m.length !== 3) throw new Error('segment invalide (attendu invité:table:siège): ' + part);
      const g = +m[0];
      if (!(g >= 0 && g < level.guests.length)) throw new Error('invité hors limites: ' + m[0]);
      placement[g] = { table: +m[1], seat: +m[2] };
    }
  }
  return placement;
}

function formatPlacement(placement) {
  return placement.map((p, g) => g + ':' + (p ? p.table + ':' + p.seat : '-:-')).join(',');
}

function planScore(opts, i, placementRaw) {
  const ctx = loadPlan(opts);
  const lv = ctx.PLAN_LEVELS[i];
  if (!lv) throw new Error('Niveau inconnu: ' + i);
  const placement = parsePlacement(lv, placementRaw);
  const valid = ctx.planValidatePlacement(lv, placement);
  const sc = ctx.planComputeScore(lv, placement);
  return {
    index: i, name: lv.name, seuil: lv.seuil,
    placementValide: valid.ok,
    placementError: valid.ok ? null : valid.error,
    ambiance: sc.ambiance, total: sc.total,
    reussi: valid.ok && sc.ambiance >= lv.seuil,
    conflicts: sc.conflicts.map((c) => ({ a: lv.guests[c.a], b: lv.guests[c.b], v: c.v, adjacent: c.adjacent })),
    happy: sc.happy.map((h) => ({ a: lv.guests[h.a], b: lv.guests[h.b] })),
    placement: formatPlacement(placement)
  };
}

// Recherche locale (hill climbing sur les échanges de sièges, avec
// redémarrages aléatoires seedés) d'un placement maximisant l'ambiance.
function planSolve(opts, i, seed) {
  opts = opts || {};
  const ctx = loadPlan({ seed: seed == null ? 1 : seed });
  const lv = ctx.PLAN_LEVELS[i];
  if (!lv) throw new Error('Niveau inconnu: ' + i);
  const n = lv.guests.length;
  const rand = seededRandom((seed == null ? 1 : seed) * 7919 + 17);

  function randomPlacement() {
    const seats = [];
    for (let t = 0; t < lv.tables; t++) for (let s = 0; s < lv.seats; s++) seats.push({ table: t, seat: s });
    for (let k = seats.length - 1; k > 0; k--) { const j = Math.floor(rand() * (k + 1)); const tmp = seats[k]; seats[k] = seats[j]; seats[j] = tmp; }
    return seats.slice(0, n);
  }

  let bestPlacement = null, bestTotal = -Infinity, bestSc = null;
  const restarts = 30;
  for (let r = 0; r < restarts; r++) {
    let placement = randomPlacement();
    let cur = ctx.planComputeScore(lv, placement).total;
    let improved = true;
    while (improved) {
      improved = false;
      for (let a = 0; a < n && !improved; a++) {
        for (let b = a + 1; b < n && !improved; b++) {
          const tmp = placement[a]; placement[a] = placement[b]; placement[b] = tmp;
          const sc = ctx.planComputeScore(lv, placement).total;
          if (sc > cur) { cur = sc; improved = true; }
          else { const t2 = placement[a]; placement[a] = placement[b]; placement[b] = t2; }
        }
      }
    }
    if (cur > bestTotal) {
      bestTotal = cur;
      bestPlacement = placement.slice();
      bestSc = ctx.planComputeScore(lv, bestPlacement);
    }
  }
  return {
    index: i, name: lv.name, seuil: lv.seuil,
    ambiance: bestSc.ambiance, total: bestSc.total,
    reussi: bestSc.ambiance >= lv.seuil,
    placement: formatPlacement(bestPlacement),
    placementDetail: bestPlacement.map((p, g) => ({ guest: lv.guests[g], table: p.table, seat: p.seat }))
  };
}

// Valide un placement : si tous les invités sont placés et l'ambiance
// atteint le seuil, enregistre le niveau comme réussi dans la sauvegarde.
function planValidate(opts, i, placementRaw) {
  opts = opts || {};
  const res = planScore(opts, i, placementRaw);
  if (!res.placementValide) return { success: false, error: res.placementError, ...res };
  if (!res.reussi) return { success: false, ambiance: res.ambiance, seuil: res.seuil, ...res };
  const store = loadStore(opts.save);
  const key = SAVE_KEYS['plan-de-table'];
  const save = readKey(store, key) || { unlocked: 0, done: {} };
  const ctx = loadPlan(opts);
  save.done[i] = Math.max(save.done[i] || 0, res.ambiance);
  save.unlocked = Math.max(save.unlocked, Math.min(i + 1, ctx.PLAN_LEVELS.length - 1));
  writeKey(store, key, save);
  writeStore(store, opts.save);
  return { success: true, niveau: i, ambiance: res.ambiance, seuil: res.seuil, save, parcours: status(opts) };
}

// ---------- Parking Panic ----------
function parkingLevels(opts) {
  const ctx = loadParking(opts);
  return {
    niveaux: ctx.PARKING_LEVELS.map((lv, i) => ({
      index: i, name: lv.name, desc: lv.desc,
      car: lv.car, carNom: ctx.CAR_SPECS[lv.car].nom,
      nbPlaces: lv.spots.length, cible: lv.target,
      voituresGarees: lv.parked.length, trafic: lv.traffic.length, pietons: (lv.pedestrians || []).length
    })),
    needDone: PARKING_NEED_DONE
  };
}

function parkingState(opts, i) {
  const ctx = loadParking(opts);
  const lv = ctx.PARKING_LEVELS[i];
  if (!lv) throw new Error('Niveau inconnu: ' + i);
  const sim = ctx.createSim(lv);
  return {
    index: i, name: lv.name, desc: lv.desc,
    car: lv.car, carNom: ctx.CAR_SPECS[lv.car].nom,
    monde: lv.world,
    start: lv.start,
    spot: lv.spots[lv.target],
    parked: lv.parked.map((p) => ({ x: p.x, y: p.y, angle: p.angle, w: p.w, h: p.h })),
    traffic: lv.traffic.map((t) => ({ path: t.path, speed: t.speed, loop: t.loop, spec: t.spec, phase: t.phase })),
    pedestrians: (lv.pedestrians || []).map((p) => ({ path: p.path, speed: p.speed, loop: p.loop, phase: p.phase, color: p.color })),
    player: { x: sim.player.x, y: sim.player.y, angle: sim.player.angle, speed: sim.player.speed, gear: sim.player.gear },
    commandes: ['up (accélérer)', 'down (freiner)', 'left/right (volant)', 'hand (frein à main)', 'gear (bascule AV/AR à l\'arrêt)']
  };
}

// Script de conduite : segments "durée:cmd+cmd+..." séparés par ; | ou retour à la ligne.
// Ex: "1.0:up; 0.5:up+left; 0.8:; 0.4:down; 0.2:gear; 1.2:up"
function parseScript(raw) {
  const segs = [];
  for (const part of String(raw).split(/[;|\n]+/)) {
    const t = part.trim();
    if (!t) continue;
    const idx = t.indexOf(':');
    if (idx < 0) throw new Error('segment sans durée (attendu "secondes:commandes"): ' + t);
    const dur = parseFloat(t.slice(0, idx));
    if (!(dur >= 0)) throw new Error('durée invalide: ' + t);
    const cmds = t.slice(idx + 1).split('+').map((s) => s.trim().toLowerCase()).filter(Boolean);
    for (const c of cmds) {
      if (!['up', 'down', 'left', 'right', 'hand', 'gear'].includes(c)) {
        throw new Error('commande inconnue: ' + c + ' (up, down, left, right, hand, gear)');
      }
    }
    segs.push({ dur, cmds });
  }
  if (!segs.length) throw new Error('script vide');
  return segs;
}

const SIM_DT = 1 / 60;

// Exécute un script sur une sim ; renvoie les événements collectés.
function runScript(sim, segs) {
  const events = [];
  for (const seg of segs) {
    if (!sim.playing) break;
    if (seg.cmds.includes('gear')) sim.toggleGear();
    const inp = {
      up: seg.cmds.includes('up'), down: seg.cmds.includes('down'),
      left: seg.cmds.includes('left'), right: seg.cmds.includes('right'),
      hand: seg.cmds.includes('hand')
    };
    const steps = Math.max(1, Math.round(seg.dur / SIM_DT));
    for (let k = 0; k < steps && sim.playing; k++) {
      Object.assign(sim.inp, inp);
      const evs = sim.step(SIM_DT);
      for (const e of evs) events.push(e);
    }
    sim.path.push(seg.dur + ':' + (seg.cmds.join('+') || ''));
  }
  return events;
}

// ---------- Sérialisation d'une sim (pilotage itératif par un agent) ----------
function simToState(sim) {
  return {
    player: {
      L: sim.player.L, W: sim.player.W, x: sim.player.x, y: sim.player.y,
      angle: sim.player.angle, speed: sim.player.speed, steer: sim.player.steer, gear: sim.player.gear
    },
    traffic: sim.traffic.map((t) => ({
      dist: t.dist, x: t.x, y: t.y, angle: t.angle, speed: t.speed,
      braking: t.braking, angry: t.angry, active: t.active, wait: t.wait
    })),
    pedestrians: (sim.pedestrians || []).map((p) => ({
      dist: p.dist, x: p.x, y: p.y, angle: p.angle, speed: p.speed,
      active: p.active, wait: p.wait, scared: p.scared
    })),
    inp: Object.assign({}, sim.inp),
    time: sim.time, shocks: sim.shocks, parkT: sim.parkT, lastShock: sim.lastShock,
    playing: sim.playing, success: sim.success, path: sim.path.slice()
  };
}

function simFromState(ctx, level, st) {
  const sim = ctx.createSim(level);
  Object.assign(sim.player, st.player);
  sim.player.spec = ctx.CAR_SPECS[level.car]; // spec non sérialisé : on le remet
  st.traffic.forEach((ts, k) => { if (sim.traffic[k]) Object.assign(sim.traffic[k], ts); });
  (st.pedestrians || []).forEach((ps, k) => { if (sim.pedestrians[k]) Object.assign(sim.pedestrians[k], ps); });
  Object.assign(sim.inp, st.inp);
  sim.time = st.time; sim.shocks = st.shocks; sim.parkT = st.parkT;
  sim.lastShock = st.lastShock; sim.playing = st.playing; sim.success = st.success;
  sim.path = (st.path || []).slice();
  return sim;
}

function simState(sim) {
  return {
    success: sim.success,
    playing: sim.playing,
    time: Math.round(sim.time * 100) / 100,
    score: sim.success || !sim.playing ? sim.score() : null,
    shocks: sim.shocks,
    parkT: Math.round(sim.parkT * 100) / 100,
    player: {
      x: Math.round(sim.player.x * 10) / 10,
      y: Math.round(sim.player.y * 10) / 10,
      angle: Math.round(sim.player.angle * 1000) / 1000,
      speed: Math.round(sim.player.speed * 10) / 10,
      gear: sim.player.gear
    }
  };
}

// Simule un script de conduite sur un niveau. Si la voiture est garée
// (maintenue 1 s dans la place cible), enregistre le chrono dans la
// sauvegarde comme dans le jeu web.
// opts.stateIn : fichier JSON d'état de sim (repart de cet état) ;
// opts.stateOut : fichier où écrire l'état final (pilotage itératif).
function parkingDrive(opts, i, scriptRaw, seed) {
  opts = opts || {};
  const ctx = loadParking({ store: loadStore(opts.save), seed: seed == null ? 1 : seed });
  const lv = ctx.PARKING_LEVELS[i];
  if (!lv) throw new Error('Niveau inconnu: ' + i);
  const segs = parseScript(scriptRaw);
  let sim;
  if (opts.stateIn) {
    const st = typeof opts.stateIn === 'string' ? JSON.parse(fs.readFileSync(opts.stateIn, 'utf8')) : opts.stateIn;
    sim = simFromState(ctx, lv, st);
  } else {
    sim = ctx.createSim(lv);
  }
  const events = runScript(sim, segs);
  if (opts.stateOut) fs.writeFileSync(opts.stateOut, JSON.stringify(simToState(sim), null, 2) + '\n');
  const state = simState(sim);
  state.index = i;
  state.name = lv.name;
  state.script = sim.path.join('; ');
  state.events = events;
  state.spot = sim.spot;
  state.simState = simToState(sim); // pour chaîner avec --state-in
  if (sim.success) {
    const store = loadStore(opts.save);
    const key = SAVE_KEYS['parking-panic'];
    const save = readKey(store, key) || { unlocked: 0, done: {}, cleared: false };
    const score = sim.score();
    if (save.done[i] == null || score < save.done[i]) save.done[i] = score;
    save.unlocked = Math.max(save.unlocked, Math.min(i + 1, ctx.PARKING_LEVELS.length - 1));
    const n = Object.keys(save.done).length;
    const newlyCleared = !save.cleared && n >= PARKING_NEED_DONE;
    if (newlyCleared) save.cleared = true;
    writeKey(store, key, save);
    writeStore(store, opts.save);
    state.niveauReussi = true;
    state.score = score;
    state.save = save;
    state.parcours = status(opts);
  } else {
    state.niveauReussi = false;
  }
  return state;
}

function angleNormLocal(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

// Coût d'une sim par rapport à la place cible (plus c'est bas, mieux c'est).
// Loin de la place, on peut tourner librement (petite pénalité d'angle) ;
// proche de la place, il faut être bien aligné (forte pénalité).
function parkCost(sim, spot) {
  if (sim.success) return -1e9 + sim.score();
  const p = sim.player;
  const d = Math.hypot(p.x - spot.x, p.y - spot.y);
  let da = Math.abs(angleNormLocal(p.angle - spot.angle));
  if (Math.abs(da - Math.PI) < da) da = Math.abs(da - Math.PI);
  const angleW = d < 120 ? 80 : 8;
  return d + da * angleW + Math.abs(p.speed) * 0.2 + sim.shocks * 30 - sim.parkT * 200;
}

// Recherche de trajectoire par faisceau (beam search), exécutée dans le
// contexte vm du jeu (solve-in-context.js) pour la vitesse. Le script
// trouvé est ensuite revalidé à dt=1/60 comme un vrai drive.
// Déterministe (seed).
function parkingSolve(opts, i, seed, beamSize, maxTime) {
  opts = opts || {};
  const ctx = loadParking({ seed: seed == null ? 42 : seed });
  const lv = ctx.PARKING_LEVELS[i];
  if (!lv) throw new Error('Niveau inconnu: ' + i);
  const res = vm.runInContext(
    '__parkingSolve(' + JSON.stringify(i) + ', ' + JSON.stringify({ beam: beamSize || 14, maxTime: maxTime || 60 }) + ')',
    ctx
  );
  // revalidation du meilleur script à dt fin (comme un vrai drive)
  const simFinal = ctx.createSim(lv);
  runScript(simFinal, parseScript(res.script));
  const state = simState(simFinal);
  return {
    index: i, name: lv.name,
    success: simFinal.success,
    solved: simFinal.success,
    script: res.script,
    time: state.time, score: state.score, shocks: simFinal.shocks,
    player: state.player, spot: res.spot
  };
}

// Pilote automatique (pure pursuit) : génère un script qui amène la
// voiture dans la place, le rejoue à dt=1/60. Marche bien pour les
// places en bataille/épi dégagées ; les créneaux serrés restent du
// pilotage manuel (parking drive).
function parkingAuto(opts, i, seed, maxTime) {
  opts = opts || {};
  const ctx = loadParking({ seed: seed == null ? 1 : seed });
  const lv = ctx.PARKING_LEVELS[i];
  if (!lv) throw new Error('Niveau inconnu: ' + i);
  const res = vm.runInContext(
    '__autopilot(' + JSON.stringify(i) + ', ' + JSON.stringify({ maxTime: maxTime || 60 }) + ')',
    ctx
  );
  const simFinal = ctx.createSim(lv);
  runScript(simFinal, parseScript(res.script));
  const state = simState(simFinal);
  return {
    index: i, name: lv.name,
    success: simFinal.success,
    solved: simFinal.success,
    script: res.script,
    time: state.time, score: state.score, shocks: simFinal.shocks,
    player: state.player, spot: res.spot
  };
}

// ---------- Catch Bird ----------
function catchbirdStatus(opts) {
  opts = opts || {};
  const store = loadStore(opts.save);
  const s = readKey(store, SAVE_KEYS['catch-bird']) || { best: 0, photos: 0 };
  return {
    best: s.best || 0, photos: s.photos || 0,
    seuil: CATCH_BIRD_SEUIL, reussi: (s.best || 0) >= CATCH_BIRD_SEUIL
  };
}

// Enregistre une photo (score en points) : un agent qui joue à Catch Bird
// par un autre canal peut ainsi faire progresser le parcours.
function catchbirdPhoto(opts, score) {
  opts = opts || {};
  score = Math.round(Number(score));
  if (!(score >= 0)) throw new Error('score invalide: ' + score);
  const store = loadStore(opts.save);
  const key = SAVE_KEYS['catch-bird'];
  const s = readKey(store, key) || { best: 0, photos: 0 };
  s.photos = (s.photos || 0) + 1;
  s.best = Math.max(s.best || 0, score);
  writeKey(store, key, s);
  writeStore(store, opts.save);
  return { best: s.best, photos: s.photos, seuil: CATCH_BIRD_SEUIL, reussi: s.best >= CATCH_BIRD_SEUIL, parcours: status(opts) };
}

// ---------- Cuisto Dingo ----------
function cuistoInfo(opts) {
  const ctx = loadCuisto(opts);
  return {
    grille: ctx.CUISTO_GRID,
    legende: { R: 'réserve (ingrédients crus)', C: 'planche (découpe)', F: 'feu (cuisson)', P: 'plan de travail (assemblage)', T: 'poubelle', S: 'comptoir (service)', '#': 'mur', '.': 'sol' },
    ingredients: Object.fromEntries(Object.entries(ctx.CUISTO_INGREDIENTS).map(([k, v]) => [k, v.nom + ' ' + v.emoji + ' (touche ' + v.touche + ')'])),
    keymap: ctx.CUISTO_KEYMAP,
    recettes: ctx.CUISTO_RECIPES.map((r) => ({
      id: r.id, nom: r.nom, emoji: r.emoji, prix: r.prix,
      parts: r.parts.map((p) => p.type + ':' + p.item)
    })),
    timing: ctx.CUISTO_TIMING,
    seuil: CUISTO_SEUIL,
    commandes: ['move:up|down|left|right (déplace d\'une case)', 'take:<ingrédient> (à la réserve)', 'interact (action contextuelle au poste adjacent)', 'wait:<n> (attend n ticks de 0.1 s)'],
    script: 'segments séparés par ; ou retour à la ligne, ex: "move:right; move:down; take:tomate; wait:20; interact"'
  };
}

// Parse un script d'actions Cuisto Dingo : "move:up; take:tomate; interact; wait:20"
function parseCuistoScript(raw) {
  const actions = [];
  for (const part of String(raw).split(/[;\n]+/)) {
    const t = part.trim();
    if (!t) continue;
    if (t.startsWith('move:')) {
      const dir = t.slice(5).trim().toLowerCase();
      if (!['up', 'down', 'left', 'right'].includes(dir)) throw new Error('direction invalide: ' + dir);
      actions.push({ move: dir });
    } else if (t.startsWith('take:')) {
      actions.push({ take: t.slice(5).trim() });
    } else if (t === 'interact') {
      actions.push({ interact: true });
    } else if (t.startsWith('wait:')) {
      const n = parseInt(t.slice(5).trim(), 10);
      if (!(n >= 0)) throw new Error('wait invalide: ' + t);
      actions.push({ wait: n });
    } else {
      throw new Error('action inconnue: ' + t + ' (move:up|down|left|right, take:<item>, interact, wait:<n>)');
    }
  }
  return actions;
}

// Sérialise l'état d'une partie pour le CLI (sans les fonctions internes)
function cuistoStateJSON(game, ctx) {
  cuistoEnsureRef(ctx);
  const st = game.state;
  const maxLost = ctx.CUISTO_TIMING.MAX_LOST;
  return {
    over: st.over,
    time: st.time,
    gameTime: st.gameTime,
    tick: st.tick,
    level: st.level,
    tutorial: st.tutorial,
    score: st.score,
    served: st.served,
    lost: st.lost,
    maxLost,
    player: { x: st.player.x, y: st.player.y, carrying: st.player.carrying },
    stations: st.stations.map((s) => ({
      id: s.id, type: s.type, label: s.label, x: s.x, y: s.y,
      state: s.state, item: s.item, progress: Math.round(s.progress * 100) / 100,
      bowl: s.bowl ? s.bowl.slice() : []
    })),
    customers: st.customers.map((c) => ({
      id: c.id, order: c.order.slice(),
      orderDetail: c.order.map((d) => {
        const r = CUISTO_REF.recipes.find((x) => x.id === d);
        return r ? r.emoji + ' ' + r.nom : d;
      }),
      patience: c.noTimeout ? '∞' : Math.round(c.patience * 10) / 10,
      maxPatience: c.maxPatience,
      noTimeout: !!c.noTimeout
    })),
    spawnTimer: Math.round(st.spawnTimer * 10) / 10,
    events: st.events.slice()
  };
}

// Noms des recettes pour l'affichage (évite de recharger le contexte)
const CUISTO_REF = { recipes: [] };
function cuistoEnsureRef(ctx) {
  if (!CUISTO_REF.recipes.length) CUISTO_REF.recipes = (ctx || loadCuisto({})).CUISTO_RECIPES;
}

// Démarre une nouvelle partie (ou reprend un état sérialisé).
// Renvoie { game, ctx } pour garder le contexte vm (bot).
function cuistoStart(opts, seed, stateIn) {
  opts = opts || {};
  const ctx = loadCuisto({ seed: seed == null ? 1 : seed });
  cuistoEnsureRef(ctx);
  let game;
  if (stateIn) {
    game = ctx.createCuisto({ seed: 1 });
    game.deserialize(typeof stateIn === 'string' ? JSON.parse(fs.readFileSync(stateIn, 'utf8')) : stateIn);
  } else {
    game = ctx.createCuisto({ seed: seed == null ? 1 : seed });
  }
  return { game, ctx };
}

// Joue un script d'actions sur une partie ; renvoie l'état final.
// opts.stateIn / opts.stateOut pour le pilotage itératif (chaînage).
function cuistoPlay(opts, scriptRaw, seed) {
  opts = opts || {};
  const actions = parseCuistoScript(scriptRaw);
  const { game, ctx } = cuistoStart(opts, seed, opts.stateIn);
  const log = [];
  for (const a of actions) {
    game.step(a);
    for (const e of game.state.events) log.push(e);
  }
  if (opts.stateOut) fs.writeFileSync(opts.stateOut, JSON.stringify(game.serialize(), null, 2) + '\n');
  const state = cuistoStateJSON(game, ctx);
  state.actions = log;
  state.script = String(scriptRaw);
  // si la partie est terminée, enregistre le score comme record
  if (game.state.over) {
    state.record = cuistoRecordScore(opts, game.state.score);
  }
  return state;
}

// Pilote automatique (bot greedy) : joue jusqu'à la fin de la partie.
function cuistoAuto(opts, seed, maxTime) {
  opts = opts || {};
  const { game, ctx } = cuistoStart(opts, seed);
  const maxTicks = Math.floor((maxTime || 300) / ctx.CUISTO_TIMING.DT);
  let ticks = 0;
  while (!game.state.over && ticks < maxTicks) {
    const a = ctx.cuistoBotAction(game);
    game.step(a);
    ticks++;
  }
  const state = cuistoStateJSON(game, ctx);
  state.ticks = ticks;
  state.duree = state.time;
  if (game.state.over) {
    state.record = cuistoRecordScore(opts, game.state.score);
  }
  return state;
}

// Enregistre un score de partie terminée (record + runs)
function cuistoRecordScore(opts, score) {
  opts = opts || {};
  score = Math.round(Number(score));
  if (!(score >= 0)) throw new Error('score invalide: ' + score);
  const store = loadStore(opts.save);
  const key = SAVE_KEYS['cuisto-dingo'];
  const s = readKey(store, key) || { best: 0, runs: 0 };
  s.runs = (s.runs || 0) + 1;
  const isRecord = score > (s.best || 0);
  s.best = Math.max(s.best || 0, score);
  writeKey(store, key, s);
  writeStore(store, opts.save);
  return { best: s.best, runs: s.runs, seuil: CUISTO_SEUIL, record: isRecord, reussi: s.best >= CUISTO_SEUIL, parcours: status(opts) };
}

function cuistoStatus(opts) {
  opts = opts || {};
  const store = loadStore(opts.save);
  const s = readKey(store, SAVE_KEYS['cuisto-dingo']) || { best: 0, runs: 0 };
  return {
    best: s.best || 0, runs: s.runs || 0,
    seuil: CUISTO_SEUIL, reussi: (s.best || 0) >= CUISTO_SEUIL
  };
}

// ---------- Registre des outils (CLI + MCP) ----------
const api = {
  status,
  saveShow, saveReset, saveExport, saveImport,
  planLevels, planShow, planScore, planSolve, planValidate,
  parkingLevels, parkingState, parkingDrive, parkingSolve, parkingAuto,
  catchbirdStatus, catchbirdPhoto,
  cuistoInfo, cuistoPlay, cuistoAuto, cuistoRecordScore, cuistoStatus,
  cuistoStart, cuistoStateJSON, parseCuistoScript
};

module.exports = {
  ROOT, SRC, SAVE_KEYS, CATCH_BIRD_SEUIL, PARKING_NEED_DONE, CUISTO_SEUIL, SIM_DT,
  defaultSavePath, loadStore, writeStore, readKey, writeKey,
  loadContext, loadPlan, loadParking, loadProgression,
  parsePlacement, formatPlacement, parseScript, runScript, parkCost, seededRandom,
  simToState, simFromState,
  api
};
