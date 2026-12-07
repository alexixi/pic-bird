'use strict';

/* Tests Plan de Table — scoring pur et structure des niveaux.
   Lancer : node --test tests/ */

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlan } = require('../cli/test-helpers');

// ---------- planValidatePlacement ----------

test('planValidatePlacement accepte un placement complet valide', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0]; // 8 invités, 2 tables de 4
  const placement = [
    { table: 0, seat: 0 }, { table: 0, seat: 1 }, { table: 0, seat: 2 }, { table: 0, seat: 3 },
    { table: 1, seat: 0 }, { table: 1, seat: 1 }, { table: 1, seat: 2 }, { table: 1, seat: 3 }
  ];
  assert.equal(ctx.planValidatePlacement(lv, placement).ok, true);
});

test('planValidatePlacement rejette un invité non placé', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  const placement = [
    { table: 0, seat: 0 }, { table: 0, seat: 1 }, { table: 0, seat: 2 }, { table: 0, seat: 3 },
    { table: 1, seat: 0 }, { table: 1, seat: 1 }, { table: 1, seat: 2 }, null
  ];
  const res = ctx.planValidatePlacement(lv, placement);
  assert.equal(res.ok, false);
  assert.match(res.error, /non placé/);
});

test('planValidatePlacement rejette un siège occupé par deux invités', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  const placement = [
    { table: 0, seat: 0 }, { table: 0, seat: 0 },
    { table: 0, seat: 2 }, { table: 0, seat: 3 },
    { table: 1, seat: 0 }, { table: 1, seat: 1 }, { table: 1, seat: 2 }, { table: 1, seat: 3 }
  ];
  const res = ctx.planValidatePlacement(lv, placement);
  assert.equal(res.ok, false);
  assert.match(res.error, /occupé/);
});

test('planValidatePlacement rejette un siège hors limites', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0]; // 2 tables (0..1), 4 sièges (0..3)
  const placement = [
    { table: 5, seat: 0 },
    { table: 0, seat: 1 }, { table: 0, seat: 2 }, { table: 0, seat: 3 },
    { table: 1, seat: 0 }, { table: 1, seat: 1 }, { table: 1, seat: 2 }, { table: 1, seat: 3 }
  ];
  const res = ctx.planValidatePlacement(lv, placement);
  assert.equal(res.ok, false);
  assert.match(res.error, /invalide/);
});

// ---------- planComputeScore ----------

test('planComputeScore : amis ensemble > ennemis ensemble', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  // Groupe A (0-3) table 0, groupe B (4-7) table 1 : hostilités séparées
  const placementA = [
    { table: 0, seat: 0 }, { table: 0, seat: 1 }, { table: 0, seat: 2 }, { table: 0, seat: 3 },
    { table: 1, seat: 0 }, { table: 1, seat: 1 }, { table: 1, seat: 2 }, { table: 1, seat: 3 }
  ];
  // Échange 0 et 4 : hostilités 0-7 et 1-4 à table
  const placementB = [
    { table: 1, seat: 0 }, { table: 0, seat: 1 }, { table: 0, seat: 2 }, { table: 0, seat: 3 },
    { table: 0, seat: 0 }, { table: 1, seat: 1 }, { table: 1, seat: 2 }, { table: 1, seat: 3 }
  ];
  const scA = ctx.planComputeScore(lv, placementA);
  const scB = ctx.planComputeScore(lv, placementB);
  assert.ok(scA.ambiance > scB.ambiance, `A(${scA.ambiance}) devrait être > B(${scB.ambiance})`);
  assert.ok(scA.ambiance >= lv.seuil, `placement A devrait réussir (${scA.ambiance} >= ${lv.seuil})`);
});

test('planComputeScore : bonus de voisinage sur les voisins directs', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  const placement = [
    { table: 0, seat: 0 }, { table: 0, seat: 1 },
    { table: 0, seat: 2 }, { table: 0, seat: 3 },
    { table: 1, seat: 0 }, { table: 1, seat: 1 }, { table: 1, seat: 2 }, { table: 1, seat: 3 }
  ];
  const sc = ctx.planComputeScore(lv, placement);
  assert.ok(sc.total > 0);
  assert.equal(ctx.planAdjacent(lv, placement, 0, 1), true);  // sièges 0 et 1
  assert.equal(ctx.planAdjacent(lv, placement, 0, 2), false); // sièges 0 et 2
  assert.equal(ctx.planAdjacent(lv, placement, 0, 3), true);  // table ronde : 0 et 3 adjacents
});

test('planSameTable / planAdjacent renvoient false si tables différentes', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  const placement = [
    { table: 0, seat: 0 }, { table: 1, seat: 0 },
    { table: 0, seat: 2 }, { table: 0, seat: 3 },
    { table: 1, seat: 1 }, { table: 1, seat: 2 }, { table: 1, seat: 3 }, { table: 0, seat: 1 }
  ];
  assert.equal(ctx.planSameTable(lv, placement, 0, 1), false);
  assert.equal(ctx.planAdjacent(lv, placement, 0, 1), false);
  assert.equal(ctx.planSameTable(lv, placement, 0, 2), true);
});

test('planRelMap construit la map des relations (clé "min_max")', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  const m = ctx.planRelMap(lv);
  assert.equal(m.get('0_1'), 3);
  assert.equal(m.get('0_7'), -3);
  assert.equal(m.get('1_2'), 2);
});

test('ambiance toujours bornée entre 0 et 100', () => {
  const ctx = loadPlan();
  for (let i = 0; i < ctx.PLAN_LEVELS.length; i++) {
    const lv = ctx.PLAN_LEVELS[i];
    const seats = [];
    for (let t = 0; t < lv.tables; t++) for (let s = 0; s < lv.seats; s++) seats.push({ table: t, seat: s });
    const sc = ctx.planComputeScore(lv, seats.slice(0, lv.guests.length));
    assert.ok(sc.ambiance >= 0 && sc.ambiance <= 100, `niveau ${i}: ${sc.ambiance} hors [0,100]`);
  }
});

// ---------- Structure des niveaux ----------

test('3 niveaux cohérents : guests == tables*seats, relations valides', () => {
  const ctx = loadPlan();
  assert.equal(ctx.PLAN_LEVELS.length, 3);
  for (const lv of ctx.PLAN_LEVELS) {
    assert.equal(lv.guests.length, lv.tables * lv.seats, `"${lv.name}"`);
    assert.ok(lv.seuil > 0 && lv.seuil <= 100);
    for (const r of lv.relations) {
      assert.ok(r.a >= 0 && r.a < lv.guests.length && r.b >= 0 && r.b < lv.guests.length);
      assert.notEqual(r.a, r.b);
      assert.ok(r.v >= -3 && r.v <= 3 && r.v !== 0, `v=${r.v}`);
    }
  }
});
