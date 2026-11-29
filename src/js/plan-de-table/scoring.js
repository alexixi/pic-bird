'use strict';

/* ============================================================
   Plan de Table — scoring pur (sans DOM), partagé entre le jeu
   web (game.js) et l'interface agent (cli/).
   - placement[g] = { table, seat } ou null
   - score d'ambiance :
       paire à la même table      -> v
       paire côte à côte (voisins) -> v + bonus de voisinage
     normalisé en % entre le pire et le meilleur cas théorique.
   ============================================================ */

const PLAN_VOISIN_BONUS = 0.5; // fraction de v ajoutée pour les voisins directs

function planRelMap(level) {
  const m = new Map();
  for (const r of level.relations) {
    const k = r.a < r.b ? r.a + '_' + r.b : r.b + '_' + r.a;
    m.set(k, r.v);
  }
  return m;
}

function planSameTable(level, placement, a, b) {
  const sa = placement[a], sb = placement[b];
  return !!(sa && sb && sa.table === sb.table);
}

function planAdjacent(level, placement, a, b) {
  const sa = placement[a], sb = placement[b];
  if (!sa || !sb || sa.table !== sb.table) return false;
  const n = level.seats;
  const d = Math.abs(sa.seat - sb.seat);
  return d === 1 || d === n - 1;
}

// Calcule le score brut, l'ambiance 0..100, et les conflits courants.
function planComputeScore(level, placement) {
  let total = 0;
  let sumPos = 0, sumNeg = 0;
  const conflicts = [];
  const happy = [];
  for (const r of level.relations) {
    if (r.v > 0) sumPos += r.v; else sumNeg += r.v;
  }
  for (const r of level.relations) {
    if (!planSameTable(level, placement, r.a, r.b)) continue;
    let c = r.v;
    if (planAdjacent(level, placement, r.a, r.b)) c += Math.round(r.v * PLAN_VOISIN_BONUS);
    total += c;
    if (r.v < 0) conflicts.push({ a: r.a, b: r.b, v: r.v, adjacent: planAdjacent(level, placement, r.a, r.b) });
    else if (r.v >= 2) happy.push({ a: r.a, b: r.b });
  }
  const maxTotal = Math.round(sumPos * (1 + PLAN_VOISIN_BONUS));
  const minTotal = Math.round(sumNeg * (1 + PLAN_VOISIN_BONUS));
  const span = maxTotal - minTotal || 1;
  const ambiance = Math.max(0, Math.min(100, Math.round(100 * (total - minTotal) / span)));
  return { total, ambiance, conflicts, happy, sumPos, sumNeg };
}

// Un placement est valide s'il place tous les invités sur des sièges libres.
function planValidatePlacement(level, placement) {
  const used = new Set();
  for (let g = 0; g < level.guests.length; g++) {
    const p = placement[g];
    if (!p) return { ok: false, error: 'Invité ' + g + ' (' + level.guests[g] + ') non placé' };
    if (p.table < 0 || p.table >= level.tables || p.seat < 0 || p.seat >= level.seats) {
      return { ok: false, error: 'Siège invalide pour ' + level.guests[g] + ' : table ' + p.table + ', siège ' + p.seat };
    }
    const k = p.table + ':' + p.seat;
    if (used.has(k)) return { ok: false, error: 'Siège ' + k + ' occupé par deux invités' };
    used.add(k);
  }
  return { ok: true };
}

if (typeof window !== 'undefined') {
  window.PlanScoring = {
    VOISIN_BONUS: PLAN_VOISIN_BONUS,
    relMap: planRelMap,
    sameTable: planSameTable,
    adjacent: planAdjacent,
    computeScore: planComputeScore,
    validatePlacement: planValidatePlacement
  };
}
