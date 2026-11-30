'use strict';

/* ============================================================
   Cuisto Dingo — moteur pur (sans DOM), partagé entre le jeu web
   (game.js) et l'interface agent (cli/).

   createCuisto({ seed }) -> game
   game.step(action) fait avancer la simulation d'une tick (DT)
   action = { move: 'up'|'down'|'left'|'right' }   (déplace d'une case)
          | { take: 'tomate' }                    (à la réserve : prend un cru)
          | { interact: true }                    (action contextuelle au poste)
          | { wait: n }                           (attend n ticks sans bouger)
   game.state est sérialisable (JSON) pour le pilotage itératif CLI.
   ============================================================ */

// ---------- Grille ----------
function cuistoParseGrid(grid) {
  const stations = [];
  const counters = {};
  const mkStation = (type, x, y, label) => {
    counters[type] = (counters[type] || 0);
    const prefix = { reserve: 'R', cut: 'C', fire: 'F', prep: 'P', trash: 'T', counter: 'S' }[type];
    stations.push({ id: prefix + counters[type]++, type, x, y, label });
  };
  let start = { x: 1, y: 1 };
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      const c = grid[y][x];
      if (c === 'R') mkStation('reserve', x, y, 'Réserve');
      else if (c === 'C') mkStation('cut', x, y, 'Planche');
      else if (c === 'F') mkStation('fire', x, y, 'Feu');
      else if (c === 'P') mkStation('prep', x, y, 'Plan de travail');
      else if (c === 'T') mkStation('trash', x, y, 'Poubelle');
      else if (c === 'S') mkStation('counter', x, y, 'Comptoir');
    }
  }
  // position de départ : première case '.' libre en haut à gauche
  outer:
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      if (grid[y][x] === '.') { start = { x, y }; break outer; }
    }
  }
  return { stations, start, w: grid[0].length, h: grid.length, grid };
}

function cuistoCellAt(parsed, x, y) {
  if (x < 0 || y < 0 || x >= parsed.w || y >= parsed.h) return '#';
  return parsed.grid[y][x];
}

function cuistoIsWall(parsed, x, y) {
  const c = cuistoCellAt(parsed, x, y);
  return c === '#' || 'RCFPTS'.includes(c);
}

// Poste adjacent au joueur (ordre de priorité si plusieurs)
const CUISTO_PRIO = ['counter', 'prep', 'cut', 'fire', 'reserve', 'trash'];
function cuistoAdjacentStation(parsed, stations, px, py) {
  const found = [];
  for (const s of stations) {
    const d = Math.abs(s.x - px) + Math.abs(s.y - py);
    if (d === 1) found.push(s);
  }
  found.sort((a, b) => CUISTO_PRIO.indexOf(a.type) - CUISTO_PRIO.indexOf(b.type));
  return found[0] || null;
}

// ---------- État initial ----------
function createCuisto(opts) {
  opts = opts || {};
  const parsed = cuistoParseGrid(CUISTO_GRID);
  let seed = (opts.seed >>> 0) || 1;
  const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  const stations = parsed.stations.map((s) => Object.assign({}, s, {
    item: null,        // item en cours de traitement (raw_X / cut_X / cooked_X / dish:id)
    progress: 0,       // 0..1
    state: 'idle',     // idle | working | done | burnt
    bowl: []           // plan de travail : parts accumulées
  }));

  const state = {
    time: 0,
    tick: 0,
    over: false,
    level: 1,
    tutorial: true,      // true tant que la première commande n'est pas servie
    gameTime: 0,         // temps de jeu effectif (hors tutoriel) -> difficulté
    player: { x: parsed.start.x, y: parsed.start.y, carrying: null, busy: 0 },
    stations,
    customers: [],
    nextCustomerId: 1,
    spawnTimer: CUISTO_TIMING.FIRST_SPAWN,
    score: 0,
    served: 0,   // clients servis
    lost: 0,     // clients partis fâchés
    events: []   // événements récents (pour le rendu web)
  };

  const game = { state, parsed, rng };

  function ev(type, data) {
    state.events.push(Object.assign({ type, tick: state.tick }, data || {}));
    if (state.events.length > 30) state.events.shift();
  }

  // ---------- Helpers ----------
  function stationByType(type) { return state.stations.filter((s) => s.type === type); }
  function stationById(id) { return state.stations.find((s) => s.id === id); }

  function partOfItem(item) {
    // 'raw_X' -> {type:'raw',item:'X'} ; 'dish:id' -> {type:'dish',item:id}
    if (!item) return null;
    if (item.startsWith('dish:')) return { type: 'dish', item: item.slice(5) };
    if (item.startsWith('burnt_')) return { type: 'burnt', item: item.slice(6) };
    const p = item.split('_');
    if (p[0] === 'raw') return { type: 'raw', item: p.slice(1).join('_') };
    if (p[0] === 'cut') return { type: 'cut', item: p.slice(1).join('_') };
    if (p[0] === 'cooked') return { type: 'cook', item: p.slice(1).join('_') };
    return null;
  }

  // Trouve la recette que le bol peut assembler (superset des parts)
  function recipeForBowl(bowl) {
    const counts = {};
    for (const it of bowl) { counts[it] = (counts[it] || 0) + 1; }
    for (const r of CUISTO_RECIPES) {
      const need = {};
      for (const p of r.parts) { const n = cuistoItemName(p); need[n] = (need[n] || 0) + 1; }
      let ok = true;
      for (const k of Object.keys(need)) if ((counts[k] || 0) < need[k]) { ok = false; break; }
      if (ok) return r;
    }
    return null;
  }

  // Consomme les parts de la recette du bol, renvoie les parts restantes
  function consumeParts(bowl, recipe) {
    const need = {};
    for (const p of recipe.parts) { const n = cuistoItemName(p); need[n] = (need[n] || 0) + 1; }
    const rest = bowl.slice();
    for (const k of Object.keys(need)) {
      for (let i = 0; i < need[k]; i++) {
        const idx = rest.indexOf(k);
        if (idx >= 0) rest.splice(idx, 1);
      }
    }
    return rest;
  }

  // ---------- Actions ----------
  function doMove(dir) {
    if (state.over) return;
    const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
    if (!d) return;
    const nx = state.player.x + d[0], ny = state.player.y + d[1];
    if (cuistoIsWall(game.parsed, nx, ny)) { ev('bump', {}); return; }
    state.player.x = nx; state.player.y = ny;
    state.player.busy = CUISTO_TIMING.MOVE_TIME;
    ev('move', { dir });
  }

  function doTake(item) {
    if (state.over) return;
    if (!CUISTO_INGREDIENTS[item]) { ev('error', { msg: 'ingrédient inconnu: ' + item }); return; }
    const adj = cuistoAdjacentStation(game.parsed, state.stations, state.player.x, state.player.y);
    if (!adj || adj.type !== 'reserve') { ev('error', { msg: 'pas à la réserve' }); return; }
    if (state.player.carrying) { ev('error', { msg: 'les mains sont pleines' }); return; }
    state.player.carrying = 'raw_' + item;
    ev('take', { item: 'raw_' + item });
  }

  function doInteract() {
    if (state.over) return;
    const p = state.player;
    const adj = cuistoAdjacentStation(game.parsed, state.stations, p.x, p.y);
    if (!adj) { ev('error', { msg: 'aucun poste à proximité' }); return; }
    const carrying = p.carrying;

    // un plat brûlé en main -> la poubelle a priorité sur tout autre poste
    if (carrying && carrying.startsWith('burnt_')) {
      const t = state.stations.find((s) => s.type === 'trash' && Math.abs(s.x - p.x) + Math.abs(s.y - p.y) === 1);
      if (t) { ev('trash', { item: carrying }); p.carrying = null; return; }
    }

    if (adj.type === 'counter') {
      // servir un plat
      if (!carrying || !carrying.startsWith('dish:')) { ev('error', { msg: 'il faut un plat pour servir' }); return; }
      const dishId = carrying.slice(5);
      const cust = state.customers.find((c) => c.order.includes(dishId));
      if (!cust) { ev('error', { msg: 'aucun client ne veut ce plat' }); return; }
      cust.order.splice(cust.order.indexOf(dishId), 1);
      p.carrying = null;
      const recipe = CUISTO_RECIPES.find((r) => r.id === dishId);
      state.score += recipe ? recipe.prix : 10;
      ev('serve', { dish: dishId, customer: cust.id, remaining: cust.order.length });
      if (cust.order.length === 0) {
        const bonus = cust.noTimeout ? CUISTO_TIMING.SCORE_BONUS
          : Math.round(CUISTO_TIMING.SCORE_BONUS * (cust.patience / cust.maxPatience));
        state.score += bonus;
        state.served++;
        const wasTutorial = !!cust.noTimeout;
        state.customers.splice(state.customers.indexOf(cust), 1);
        ev('happy', { customer: cust.id, bonus });
        if (wasTutorial && state.tutorial) {
          state.tutorial = false;
          state.spawnTimer = CUISTO_TIMING.FIRST_SPAWN;
          ev('tutorialDone', {});
        }
      }
      return;
    }

    if (adj.type === 'trash') {
      if (carrying) { p.carrying = null; ev('trash', { item: carrying }); }
      else if (adj.bowl && adj.bowl.length) { adj.bowl = []; ev('trash', { item: 'bol vidé' }); }
      else if (adj.item) { adj.item = null; adj.state = 'idle'; adj.progress = 0; ev('trash', { item: adj.item }); }
      else ev('error', { msg: 'rien à jeter' });
      return;
    }

    if (adj.type === 'reserve') { ev('error', { msg: 'utilise take:<ingrédient>' }); return; }

    // planche / feu / plan de travail
    if (carrying) {
      const part = partOfItem(carrying);
      if (adj.type === 'cut' && part && part.type === 'raw' && adj.state === 'idle') {
        adj.item = 'cut_' + part.item; adj.state = 'working'; adj.progress = 0; p.carrying = null;
        ev('start', { station: adj.id, item: adj.item });
        return;
      }
      if (adj.type === 'fire' && part && (part.type === 'cut' || part.type === 'raw') && adj.state === 'idle') {
        adj.item = 'cooked_' + part.item; adj.state = 'working'; adj.progress = 0; p.carrying = null;
        ev('start', { station: adj.id, item: adj.item });
        return;
      }
      if (adj.type === 'prep' && part && (part.type === 'cut' || part.type === 'cook' || part.type === 'raw') && adj.state !== 'working') {
        adj.bowl.push(carrying); p.carrying = null;
        ev('bowl', { item: carrying, bowl: adj.bowl.slice() });
        const r = recipeForBowl(adj.bowl);
        if (r && adj.state === 'idle') {
          adj.state = 'working'; adj.progress = 0; adj.item = 'dish:' + r.id; adj.recipe = r.id;
          ev('assemble', { recipe: r.id });
        }
        return;
      }
      ev('error', { msg: 'action impossible ici (portait: ' + carrying + ', poste: ' + adj.type + ' ' + adj.state + ')' });
      return;
    }

    // mains vides : ramasser le résultat d'un poste (prêt OU brûlé -> poubelle ensuite)
    if ((adj.state === 'done' || adj.state === 'burnt') && adj.item) {
      p.carrying = adj.item;
      if (adj.type === 'prep') {
        // consomme les parts de la recette du bol
        const r = CUISTO_RECIPES.find((x) => x.id === adj.recipe);
        if (r) adj.bowl = consumeParts(adj.bowl, r);
      }
      adj.item = null; adj.state = 'idle'; adj.progress = 0; adj.recipe = null;
      ev('pickup', { station: adj.id, item: p.carrying, burnt: adj.state === 'burnt' || p.carrying.startsWith('burnt_') });
      return;
    }
    ev('error', { msg: 'rien à prendre (poste ' + adj.type + ' : ' + adj.state + ')' });
  }

  // ---------- Tick ----------
  function step(action) {
    action = action || {};
    if (state.over) return state;
    state.events = [];

    if (action.move) doMove(action.move);
    if (action.take) doTake(action.take);
    if (action.interact) doInteract();

    const n = action.wait && action.wait > 0 ? Math.floor(action.wait) : 1;
    for (let i = 0; i < n; i++) {
      if (state.over) break;
      tickOnce();
    }
    return state;
  }

  function tickOnce() {
    state.tick++;
    state.time = Math.round((state.time + CUISTO_TIMING.DT) * 100) / 100;
    if (!state.tutorial) state.gameTime = Math.round((state.gameTime + CUISTO_TIMING.DT) * 100) / 100;
    state.level = cuistoLevelAt(state.gameTime);
    if (state.player.busy > 0) state.player.busy = Math.max(0, state.player.busy - CUISTO_TIMING.DT);

    // progression des postes
    for (const s of state.stations) {
      if (s.state === 'working') {
        const total = s.type === 'cut' ? CUISTO_TIMING.CUT_TIME
          : s.type === 'fire' ? CUISTO_TIMING.COOK_TIME
          : CUISTO_TIMING.ASSEMBLE_TIME;
        s.progress += CUISTO_TIMING.DT / total;
        if (s.progress >= 1) {
          // sur un feu, progress repart de 0 : c'est le compte à rebours avant brûlure
          s.progress = s.type === 'fire' ? 0 : 1;
          s.state = 'done';
          ev('done', { station: s.id, item: s.item });
        }
      } else if (s.state === 'done' && s.type === 'fire') {
        // un plat cuit laissé sur le feu finit par brûler (progress 0 -> 1 sur BURN_TIME)
        s.progress += CUISTO_TIMING.DT / CUISTO_TIMING.BURN_TIME;
        if (s.progress >= 1) {
          s.state = 'burnt'; s.item = 'burnt_' + s.item.replace('cooked_', '');
          ev('burnt', { station: s.id, item: s.item });
        }
      }
    }

    // patience des clients (le client tutoriel n'a pas de limite de temps)
    for (const c of state.customers) {
      if (c.noTimeout) continue;
      c.patience -= CUISTO_TIMING.DT;
      if (c.patience <= 0) {
        state.lost++;
        state.customers.splice(state.customers.indexOf(c), 1);
        ev('angry', { customer: c.id });
        if (state.lost >= CUISTO_TIMING.MAX_LOST) {
          state.over = true;
          ev('gameover', { score: state.score, served: state.served, lost: state.lost });
        }
      }
    }

    // apparition d'un nouveau client
    if (!state.over) {
      state.spawnTimer -= CUISTO_TIMING.DT;
      if (state.spawnTimer <= 0 && state.customers.length < CUISTO_TIMING.MAX_CUSTOMERS) {
        if (state.tutorial) {
          // premier client : la commande la plus simple, seul, sans limite de temps
          const patience = cuistoPatienceAt(1);
          state.customers.push({
            id: state.nextCustomerId++,
            order: [CUISTO_TIMING.TUTORIAL_DISH],
            patience,
            maxPatience: patience,
            noTimeout: true
          });
          ev('spawn', { customer: state.nextCustomerId - 1, order: [CUISTO_TIMING.TUTORIAL_DISH], tutorial: true });
          state.spawnTimer = 1e9; // plus d'apparition tant que le tutoriel n'est pas fini
        } else {
          state.spawnTimer = cuistoSpawnAt(state.level) * (0.7 + game.rng() * 0.6);
          const recipes = cuistoRecipesAt(state.level);
          const size = 1 + Math.floor(game.rng() * cuistoOrderSizeAt(state.level));
          const order = [];
          for (let k = 0; k < size; k++) {
            order.push(recipes[Math.floor(game.rng() * recipes.length)].id);
          }
          const patience = cuistoPatienceAt(state.level);
          state.customers.push({
            id: state.nextCustomerId++,
            order,
            patience,
            maxPatience: patience
          });
          ev('spawn', { customer: state.nextCustomerId - 1, order: order.slice() });
        }
      }
    }
  }

  // ---------- Sérialisation (pilotage itératif CLI) ----------
  game.step = step;
  game.serialize = () => JSON.parse(JSON.stringify({
    state: {
      time: state.time, tick: state.tick, over: state.over, level: state.level,
      tutorial: state.tutorial, gameTime: state.gameTime,
      player: state.player, stations: state.stations, customers: state.customers,
      nextCustomerId: state.nextCustomerId, spawnTimer: state.spawnTimer,
      score: state.score, served: state.served, lost: state.lost
    },
    seed
  }));
  game.deserialize = (data) => {
    seed = data.seed >>> 0;
    Object.assign(state, data.state);
    state.stations = data.state.stations; // refs déjà bonnes
    state.events = [];
  };
  // getters internes pour le bot
  game._partOfItem = partOfItem;
  game._recipeForBowl = recipeForBowl;
  game._stationByType = stationByType;
  game._adjacent = () => cuistoAdjacentStation(game.parsed, state.stations, state.player.x, state.player.y);

  return game;
}

// ---------- Bot (pilote automatique greedy) ----------
// À chaque tick, choisit l'action la plus utile : servir, récupérer,
// lancer une cuisson/découpe, prendre un ingrédient, assembler.
function cuistoBotAction(game) {
  const st = game.state;
  if (st.over) return { wait: 1 };
  const p = st.player;
  const parsed = game.parsed;
  const adj = game._adjacent();
  const adjType = adj ? adj.type : null;
  const goTo = (s) => ({ move: stepToward(p, s.x, s.y, parsed) });

  // 1. on porte quelque chose -> le déposer au bon poste
  if (p.carrying) {
    const part = game._partOfItem(p.carrying);
    let targetType;
    if (part.type === 'dish') targetType = 'counter';
    else if (part.type === 'burnt') targetType = 'trash';
    else if (part.type === 'raw') targetType = rawTargetType(part.item, st);
    else if (part.type === 'cut') targetType = cutTargetType(part.item, st);
    else targetType = 'prep'; // cooked
    if (adjType === targetType) {
      // planche/feu : n'accepter que si le poste est libre
      if ((targetType === 'cut' || targetType === 'fire') && adj.state !== 'idle') return { wait: 1 };
      return { interact: true };
    }
    const spots = st.stations.filter((s) => s.type === targetType);
    const free = spots.find((s) => s.state === 'idle');
    return goTo(free || spots[0]);
  }

  // 2. un résultat est prêt sur un poste -> aller le chercher
  const done = st.stations.find((s) => s.state === 'done');
  if (done) {
    if (adj && adj.id === done.id) return { interact: true };
    return goTo(done);
  }

  // 3. lancer la prochaine étape de la commande la plus urgente
  const cust = st.customers.slice().sort((a, b) => a.patience - b.patience)[0];
  if (!cust) return { wait: 1 };
  const need = nextNeededPart(st, cust, game);
  if (!need) return { wait: 1 };

  // la part est déjà produite (bol / poste en cours ou prêt) -> attendre
  const name = cuistoItemName(need);
  const prep = st.stations.find((s) => s.type === 'prep');
  const exists = (nm) => prep.bowl.includes(nm) ||
    st.stations.some((s) => s.item === nm && (s.state === 'working' || s.state === 'done'));
  if (exists(name)) return { wait: 1 };

  // un précurseur est déjà dans le tuyau (ex: cut_X pour cook:X) -> le récupérer ou attendre
  const precursor = need.type === 'cook' ? 'cut_' + need.item
    : need.type === 'cut' ? 'raw_' + need.item : null;
  if (precursor && exists(precursor)) {
    const precDone = st.stations.find((s) => s.item === precursor && s.state === 'done');
    if (precDone) return adj && adj.id === precDone.id ? { interact: true } : goTo(precDone);
    return { wait: 1 };
  }

  // le poste qui traitera cette part est-il en cours ? -> attendre qu'il se libère
  const needStationType = need.type === 'cut' ? 'cut' : need.type === 'cook' ? 'fire' : 'prep';
  const stationBusy = st.stations.some((s) => s.type === needStationType && s.state === 'working');
  if (stationBusy) return { wait: 1 };

  // produire cette part : prendre le cru à la réserve
  const reserve = st.stations.find((s) => s.type === 'reserve');
  if (adjType === 'reserve') return { take: need.item };
  return goTo(reserve);
}

// Prochaine part nécessaire pour la commande d'un client
function nextNeededPart(st, cust, game) {
  for (const dishId of cust.order) {
    const recipe = CUISTO_RECIPES.find((r) => r.id === dishId);
    if (!recipe) continue;
    const bowl = st.stations.find((s) => s.type === 'prep').bowl;
    for (const part of recipe.parts) {
      const name = cuistoItemName(part);
      // déjà dans le bol ?
      if (bowl.includes(name)) continue;
      // en cours ou prêt sur un poste ?
      const busy = st.stations.some((s) => s.item === name && (s.state === 'working' || s.state === 'done'));
      if (busy) continue;
      return part;
    }
  }
  return null;
}

// Où doit aller un ingrédient cru porté, selon les commandes en cours ?
// cut:X demandé -> planche ; cook:X demandé -> feu (le feu accepte le cru) ; sinon -> plan de travail
function rawTargetType(item, st) {
  for (const c of st.customers) {
    for (const dishId of c.order) {
      const r = CUISTO_RECIPES.find((x) => x.id === dishId);
      if (!r) continue;
      if (r.parts.some((p) => p.type === 'cut' && p.item === item)) return 'cut';
      if (r.parts.some((p) => p.type === 'cook' && p.item === item)) return 'fire';
    }
  }
  return 'prep';
}

// Où doit aller un ingrédient coupé porté ? feu s'il doit être cuit, sinon plan de travail
function cutTargetType(item, st) {
  for (const c of st.customers) {
    for (const dishId of c.order) {
      const r = CUISTO_RECIPES.find((x) => x.id === dishId);
      if (r && r.parts.some((p) => p.type === 'cook' && p.item === item)) return 'fire';
    }
  }
  return 'prep';
}

// Un pas vers une cible (case libre ou poste) : BFS depuis le joueur.
// Si la cible est un poste (non franchissable), on s'arrête sur une case adjacente.
function stepToward(p, tx, ty, parsed) {
  const W = parsed.w, H = parsed.h;
  const startIdx = p.y * W + p.x;
  const isGoal = (x, y) => (x === tx && y === ty) ||
    (cuistoIsWall(parsed, tx, ty) && Math.abs(x - tx) + Math.abs(y - ty) === 1);
  if (isGoal(p.x, p.y)) return 'up';
  const prev = new Int16Array(W * H).fill(-1);
  const q = [startIdx];
  prev[startIdx] = startIdx;
  const DIRS = [ [0, -1], [0, 1], [-1, 0], [1, 0] ];
  let goalIdx = -1;
  while (q.length) {
    const cur = q.shift();
    const cx = cur % W, cy = Math.floor(cur / W);
    if (isGoal(cx, cy)) { goalIdx = cur; break; }
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (prev[ni] !== -1) continue;
      if (cuistoIsWall(parsed, nx, ny)) continue;
      prev[ni] = cur;
      q.push(ni);
    }
  }
  if (goalIdx < 0) return 'up';
  // remonte jusqu'au premier pas depuis le départ
  let cur = goalIdx;
  while (prev[cur] !== startIdx) cur = prev[cur];
  const cx = cur % W, cy = Math.floor(cur / W);
  if (cx === p.x && cy === p.y - 1) return 'up';
  if (cx === p.x && cy === p.y + 1) return 'down';
  if (cx === p.x - 1 && cy === p.y) return 'left';
  if (cx === p.x + 1 && cy === p.y) return 'right';
  return 'up';
}

if (typeof window !== 'undefined') {
  window.CuistoEngine = { createCuisto, cuistoBotAction, cuistoParseGrid, cuistoIsWall, cuistoAdjacentStation, cuistoCellAt };
}
