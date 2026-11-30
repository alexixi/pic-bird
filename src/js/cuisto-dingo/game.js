'use strict';

/* ============================================================
   Cuisto Dingo — interface web (rendu DOM cartoon + boucle temps réel)
   La logique pure est dans engine.js (createCuisto), partagée avec la CLI.
   ============================================================ */

// ---------- Progression (localStorage) ----------
const SAVE_KEY = 'picbird.cuistoDingo';
function loadSave() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || { best: 0, runs: 0 }; }
  catch (e) { return { best: 0, runs: 0 }; }
}
function storeSave(s) { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); }

// ---------- État ----------
let game = null;
let running = false;
let paused = false;
let save = loadSave();
let lastTs = 0;
let acc = 0;
const FIXED_DT = 1 / 60; // boucle fixe

const $ = (id) => document.getElementById(id);
const el = {
  score: $('hScore'), served: $('hServed'), lost: $('hLost'), maxLost: $('hMaxLost'),
  level: $('hLevel'), best: $('hBest'),
  customers: $('customers'), kitchen: $('kitchen'), stations: $('stations'),
  recipes: $('recipes'), reserveList: $('reserveList'), carry: $('carryInfo'), toast: $('toast'),
  start: $('start'), startBtn: $('startBtn'),
  goOverlay: $('gameoverOverlay'), goText: $('goText'), goRecord: $('goRecord'), goRetry: $('goRetry'),
  btnPause: $('btnPause'), btnRestart: $('btnRestart')
};
el.maxLost.textContent = CUISTO_TIMING.MAX_LOST;
el.best.textContent = save.best || 0;

// ---------- Rendu de la cuisine ----------
const STATION_EMOJI = { reserve: '🥦', cut: '✂️', fire: '🔥', prep: '🍽️', trash: '🗑️', counter: '🛎️' };
const STATION_LABEL = { reserve: 'Réserve', cut: 'Planche', fire: 'Feu', prep: 'Assemblage', trash: 'Poubelle', counter: 'Comptoir' };
const CUSTOMER_FACES = ['😀', '🤠', '😋', '🧐', '😎', '🥸', '🤤', '😏'];

function itemEmoji(item) {
  if (!item) return '';
  if (item.startsWith('dish:')) {
    const r = CUISTO_RECIPES.find((x) => x.id === item.slice(5));
    return r ? r.emoji : '🍽️';
  }
  const part = item.split('_');
  const ing = CUISTO_INGREDIENTS[part.slice(1).join('_')];
  return ing ? ing.emoji : '❓';
}

function buildKitchen() {
  el.kitchen.innerHTML = '';
  const parsed = game.parsed;
  for (let y = 0; y < parsed.h; y++) {
    for (let x = 0; x < parsed.w; x++) {
      const c = parsed.grid[y][x];
      const cell = document.createElement('div');
      cell.className = 'cell' + (c === '#' ? ' wall' : '');
      cell.dataset.x = x; cell.dataset.y = y;
      if (c !== '#' && c !== '.') {
        cell.classList.add('station');
        const st = game.state.stations.find((s) => s.x === x && s.y === y);
        if (st) {
          cell.dataset.station = st.id;
          cell.innerHTML = '<span class="sicon">' + STATION_EMOJI[st.type] + '</span>' +
            '<span class="sitem"></span><span class="slabel">' + STATION_LABEL[st.type] + '</span><span class="bar"><span></span></span>';
        }
      }
      el.kitchen.appendChild(cell);
    }
  }
  // joueur (placé dans sa case de départ)
  const p = document.createElement('div');
  p.id = 'player';
  p.innerHTML = '🧑‍🍳<span class="carry"></span>';
  const startCell = el.kitchen.querySelector('[data-x="' + game.state.player.x + '"][data-y="' + game.state.player.y + '"]');
  (startCell || el.kitchen).appendChild(p);
}

function renderKitchen() {
  const p = game.state.player;
  const pEl = $('player');
  // déplace le cuistot dans sa cellule courante
  const cell = el.kitchen.querySelector('[data-x="' + p.x + '"][data-y="' + p.y + '"]');
  if (cell && pEl.parentElement !== cell) cell.appendChild(pEl);
  pEl.querySelector('.carry').textContent = itemEmoji(p.carrying);

  // postes
  for (const s of game.state.stations) {
    const cell = el.kitchen.querySelector('[data-station="' + s.id + '"]');
    if (!cell) continue;
    const itemEl = cell.querySelector('.sitem');
    const bar = cell.querySelector('.bar span');
    cell.classList.remove('fire-done', 'fire-burnt', 'fire-warning', 'prep-working');
    if (s.type === 'prep' && s.bowl.length && !s.item) {
      itemEl.textContent = s.bowl.map(itemEmoji).join('');
    } else {
      itemEl.textContent = itemEmoji(s.item);
    }
    bar.style.width = (s.progress * 100) + '%';
    if (s.state === 'burnt') cell.classList.add('fire-burnt');
    else if (s.state === 'done') {
      cell.classList.add('fire-done');
      if (s.type === 'fire' && s.progress > 0.7) cell.classList.add('fire-warning');
    }
    else if (s.state === 'working') { if (s.type === 'prep') cell.classList.add('prep-working'); }
  }
}

function renderCustomers() {
  el.customers.innerHTML = '';
  for (const c of game.state.customers) {
    const div = document.createElement('div');
    div.className = 'customer';
    const ratio = Math.max(0, c.patience / c.maxPatience);
    const cls = ratio > 0.5 ? 'ok' : ratio > 0.25 ? 'warn' : 'danger';
    const dishes = c.order.map((d) => {
      const r = CUISTO_RECIPES.find((x) => x.id === d);
      return '<span class="dish" title="' + (r ? r.nom : d) + '">' + (r ? r.emoji : '❓') + '</span>';
    }).join('');
    const patienceHtml = c.noTimeout
      ? '<div class="patience"><span class="ok" style="width:100%"></span></div><span class="nolimit">∞ sans limite de temps</span>'
      : '<div class="patience"><span class="' + cls + '" style="width:' + (ratio * 100) + '%"></span></div>';
    div.innerHTML = '<span class="face">' + CUSTOMER_FACES[c.id % CUSTOMER_FACES.length] + '</span>' +
      (c.noTimeout ? '<span class="tut-badge">1ʳᵉ commande</span>' : '') +
      '<div class="order">' + dishes + '</div>' + patienceHtml;
    el.customers.appendChild(div);
  }
  if (!game.state.customers.length) {
    el.customers.innerHTML = '<p style="color:var(--muted);font-size:13px;">Aucun client pour le moment…</p>';
  }
}

function renderStations() {
  el.stations.innerHTML = '';
  for (const s of game.state.stations) {
    const row = document.createElement('div');
    row.className = 'stationRow ' + s.state;
    let stateTxt = 'libre';
    if (s.state === 'working') stateTxt = 'en cours ' + Math.round(s.progress * 100) + ' %';
    else if (s.state === 'done') {
      stateTxt = 'prêt !';
      // sur un feu : compte à rebours avant que ça brûle
      if (s.type === 'fire') {
        const left = Math.max(0, (1 - s.progress) * CUISTO_TIMING.BURN_TIME);
        stateTxt += ' — brûle dans ' + left.toFixed(1) + ' s';
        if (left < 6) row.classList.add('burn-soon');
      }
    }
    else if (s.state === 'burnt') stateTxt = 'brûlé 💀 — récupérez-le (Espace) puis jetez-le 🗑️';
    row.innerHTML = '<span class="sicon">' + STATION_EMOJI[s.type] + '</span>' +
      '<span><b>' + STATION_LABEL[s.type] + '</b> ' + (s.item ? itemEmoji(s.item) + ' ' + s.item : (s.bowl.length ? s.bowl.map(itemEmoji).join('') : '')) + '</span>' +
      '<span class="sstate">' + stateTxt + '</span>';
    el.stations.appendChild(row);
  }
}

function renderRecipes() {
  const lvl = game ? game.state.level : 1;
  const avail = cuistoRecipesAt(lvl);
  el.recipes.innerHTML = '';
  for (const r of CUISTO_RECIPES) {
    const div = document.createElement('div');
    const locked = !avail.includes(r);
    div.className = 'recipe' + (locked ? ' locked' : '');
    const parts = r.parts.map((p) => {
      const ing = CUISTO_INGREDIENTS[p.item];
      const icon = p.type === 'raw' ? '🥦' : p.type === 'cut' ? '✂️' : '🔥';
      return icon + (ing ? ing.emoji : '');
    }).join(' ');
    div.innerHTML = '<span class="rname">' + r.emoji + ' ' + r.nom + '</span>' +
      '<span class="rparts">' + parts + '</span>' +
      '<span class="rprice">' + r.prix + ' pts</span>';
    el.recipes.appendChild(div);
  }
}

function renderReserveList() {
  el.reserveList.innerHTML = '';
  for (const id of Object.keys(CUISTO_INGREDIENTS)) {
    const ing = CUISTO_INGREDIENTS[id];
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.title = ing.nom;
    chip.innerHTML = '<span class="key">' + ing.touche + '</span><span>' + ing.emoji + '</span>';
    el.reserveList.appendChild(chip);
  }
}

function renderHud() {
  const st = game.state;
  el.score.textContent = st.score;
  el.served.textContent = st.served;
  el.lost.textContent = st.lost;
  el.level.textContent = st.tutorial ? 'tuto' : st.level;
  el.best.textContent = Math.max(save.best || 0, st.score);
  el.carry.textContent = st.player.carrying
    ? 'En main : ' + itemEmoji(st.player.carrying) + ' ' + st.player.carrying
    : 'Mains vides';
}

let toastTimer = null;
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2200);
}

function renderAll() {
  if (!game) return;
  renderKitchen();
  renderCustomers();
  renderStations();
  renderReserveList();
  renderRecipes();
  renderHud();
}

// ---------- Boucle de jeu ----------
function loop(ts) {
  if (!running) return;
  requestAnimationFrame(loop);
  if (paused) { lastTs = ts; return; }
  if (!lastTs) lastTs = ts;
  acc += Math.min(0.1, (ts - lastTs) / 1000);
  lastTs = ts;
  while (acc >= FIXED_DT) {
    acc -= FIXED_DT;
    if (!game.state.over) game.step({ wait: 1 });
  }
  // toasts sur événements marquants
  for (const e of game.state.events || []) {
    if (e.type === 'spawn') {
      const noms = e.order.map((d) => {
        const r = CUISTO_RECIPES.find((x) => x.id === d);
        return r ? r.emoji + ' ' + r.nom : d;
      }).join(', ');
      toast(e.tutorial
        ? 'Première commande, sans limite de temps : ' + noms + ' 🥬→✂️→🍽️→🛎️'
        : 'Nouveau client : ' + noms + ' 🛎️');
    }
    else if (e.type === 'tutorialDone') toast('Bien joué ! Le vrai service commence… 🔥');
    else if (e.type === 'happy') toast('Client ' + e.customer + ' parti content ! +' + e.bonus + ' bonus 🎉');
    else if (e.type === 'angry') toast('Client ' + e.customer + ' parti fâché 😡');
    else if (e.type === 'done' && e.station && game.state.stations.find((s) => s.id === e.station && s.type === 'fire'))
      toast('🔥 Un plat est cuit ! Récupérez-le avant qu\'il brûle');
    else if (e.type === 'burnt') toast('C\'est brûlé ! 🔥💀 direction la poubelle');
    else if (e.type === 'gameover') onGameOver();
  }
  renderAll();
}

function onGameOver() {
  running = false;
  const st = game.state;
  save.runs = (save.runs || 0) + 1;
  const isRecord = st.score > (save.best || 0);
  if (isRecord) save.best = st.score;
  storeSave(save);
  el.goText.textContent = 'Score final : ' + st.score + ' pts — ' + st.served + ' client(s) servis, ' + st.lost + ' perdus.';
  el.goRecord.textContent = isRecord ? '🏆 Nouveau record !' : 'Record : ' + save.best + ' pts';
  el.goOverlay.classList.remove('hidden');
}

// ---------- Entrées clavier ----------
const DIR_KEYS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  z: 'up', s: 'down', q: 'left', d: 'right',
  w: 'up', ArrowUp2: 'up', S: 'down', Q: 'left', D: 'right', W: 'up'
};
let moveCooldown = 0;

document.addEventListener('keydown', (e) => {
  if (!running || paused || !game || game.state.over) return;
  const k = e.key;
  if (k === ' ') { e.preventDefault(); game.step({ interact: true }); renderAll(); return; }
  const dir = DIR_KEYS[k] || DIR_KEYS[k.length === 1 ? k.toLowerCase() : k];
  if (dir && moveCooldown <= 0) {
    game.step({ move: dir });
    moveCooldown = CUISTO_TIMING.MOVE_TIME;
    renderAll();
    e.preventDefault();
  }
  // raccourcis ingrédient : la touche indiquée dans le panneau latéral
  const item = CUISTO_KEYMAP[k.length === 1 ? k.toLowerCase() : k];
  if (item) { game.step({ take: item }); renderAll(); }
});

// le cooldown de déplacement avance avec le temps réel
setInterval(() => { if (moveCooldown > 0) moveCooldown -= 0.05; }, 50);

// ---------- Boutons ----------
el.startBtn.addEventListener('click', () => {
  el.start.classList.add('hidden');
  startGame();
});
el.goRetry.addEventListener('click', () => {
  el.goOverlay.classList.add('hidden');
  startGame();
});
el.btnRestart.addEventListener('click', () => startGame());
el.btnPause.addEventListener('click', () => {
  paused = !paused;
  el.btnPause.textContent = paused ? 'Reprendre' : 'Pause';
});

function startGame() {
  game = createCuisto({ seed: (Date.now() % 100000) | 0 });
  running = true;
  paused = false;
  el.btnPause.textContent = 'Pause';
  acc = 0; lastTs = 0;
  buildKitchen();
  renderAll();
  requestAnimationFrame(loop);
}
