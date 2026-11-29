'use strict';

/* ============================================================
   Pic'Bird — progression des jeux
   - GAMES : les jeux disponibles
   - Tous les jeux sont accessibles dès le début
   - l'état de chaque jeu est lu dans sa propre clé localStorage,
     écrite par le jeu lui-même :
       catch-bird    -> picbird.catchBird    { best, photos }
       plan-de-table -> picbird.planDeTable  { unlocked, done: {idx: ambiance} }
       parking-panic -> picbird.parkingPanic { unlocked, done: {idx: chrono}, cleared }
   ============================================================ */

const CATCH_BIRD_SEUIL = 100;  // record (pts) à battre pour réussir Catch Bird

const GAMES = [
  {
    id: 'catch-bird',
    title: 'Catch Bird',
    tagline: 'Safari photo dans la vallée',
    desc: 'Photographiez les oiseaux sans les effrayer. Cadrage, mise au point, flou, rareté, pose : chaque photo est notée.',
    path: 'js/catch-bird/index.html',
    icon: 'bird',
    theme: 'bird'
  },
  {
    id: 'plan-de-table',
    title: 'Plan de Table',
    tagline: 'Amis, ennemis et tables rondes',
    desc: 'Placez les invités autour des tables selon leurs relations pour maximiser l’ambiance du dîner.',
    path: 'js/plan-de-table/index.html',
    icon: 'table',
    theme: 'table'
  },
  {
    id: 'parking-panic',
    title: 'Parking Panic',
    tagline: 'Se garer au clavier',
    desc: 'Garez-vous dans la place cible entre voitures mal garées et circulation, le plus vite possible.',
    path: 'js/parking-panic/index.html',
    icon: 'car',
    theme: 'car'
  }
];

const SAVE_KEYS = {
  'catch-bird': 'picbird.catchBird',
  'plan-de-table': 'picbird.planDeTable',
  'parking-panic': 'picbird.parkingPanic'
};

function readGameSave(id) {
  try {
    const raw = localStorage.getItem(SAVE_KEYS[id]);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

// Progression interne d'un jeu -> { cleared: bool, ratio: number, detail: string }
function gameProgress(id) {
  const s = readGameSave(id);
  if (id === 'catch-bird') {
    const best = s && s.best ? s.best : 0;
    const photos = s && s.photos ? s.photos : 0;
    return {
      cleared: best >= CATCH_BIRD_SEUIL,
      ratio: Math.min(1, best / CATCH_BIRD_SEUIL),
      detail: best > 0
        ? 'Record ' + best + ' pts · ' + photos + ' photo' + (photos > 1 ? 's' : '')
        : 'Aucune photo pour le moment'
    };
  }
  if (id === 'plan-de-table') {
    const done = s && s.done ? s.done : {};
    const n = Object.keys(done).length;
    const total = (typeof PLAN_LEVELS !== 'undefined') ? PLAN_LEVELS.length : 3;
    const bestAmb = n ? Math.max.apply(null, Object.keys(done).map((k) => done[k])) : 0;
    return {
      cleared: n >= total,
      ratio: n / total,
      detail: n > 0
        ? 'Niveaux réussis ' + n + '/' + total + ' · meilleure ambiance ' + Math.round(bestAmb) + ' %'
        : 'Aucun niveau réussi sur ' + total
    };
  }
  if (id === 'parking-panic') {
    const done = s && s.done ? s.done : {};
    const n = Object.keys(done).length;
    const total = (typeof PARKING_LEVELS !== 'undefined') ? PARKING_LEVELS.length : 8;
    return {
      cleared: !!(s && s.cleared),
      ratio: n / total,
      detail: n > 0
        ? 'Niveaux réussis ' + n + '/' + total
        : 'Aucun niveau réussi sur ' + total
    };
  }
  return { cleared: false, ratio: 0, detail: '' };
}

// Etats des jeux : [{ game, unlocked, cleared, detail }], dans l'ordre des jeux
// Tous les jeux sont toujours accessibles
function parcours() {
  return GAMES.map((g) => {
    const p = gameProgress(g.id);
    return { game: g, unlocked: true, cleared: p.cleared, ratio: p.ratio, detail: p.detail };
  });
}

function resetProgression() {
  for (const k of Object.keys(SAVE_KEYS)) {
    try { localStorage.removeItem(SAVE_KEYS[k]); } catch (e) {}
  }
}

window.Progression = { GAMES, CATCH_BIRD_SEUIL, parcours, resetProgression, readGameSave };
