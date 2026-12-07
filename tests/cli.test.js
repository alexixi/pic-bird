'use strict';

/* Tests CLI — parsing (placement, script), sauvegarde fichier,
   progression du parcours, intégration parking drive, export/import.
   Lancer : node --test tests/ */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { core, loadPlan, tmpFile, cleanupTmp } = require('../cli/test-helpers');

// ---------- parsePlacement / formatPlacement ----------

test('parsePlacement parse "invité:table:siège"', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  const p = core.parsePlacement(lv, '0:0:0,1:0:1,2:0:2,3:0:3,4:1:0,5:1:1,6:1:2,7:1:3');
  assert.equal(p.length, 8);
  assert.deepEqual(p[0], { table: 0, seat: 0 });
  assert.deepEqual(p[7], { table: 1, seat: 3 });
});

test('parsePlacement accepte JSON objet et JSON tableau', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  const p1 = core.parsePlacement(lv, JSON.stringify({ 0: { table: 0, seat: 0 }, 1: { table: 1, seat: 2 } }));
  assert.deepEqual(p1[0], { table: 0, seat: 0 });
  assert.deepEqual(p1[1], { table: 1, seat: 2 });
  assert.equal(p1[2], null);
  const p2 = core.parsePlacement(lv, JSON.stringify([{ guest: 0, table: 0, seat: 1 }]));
  assert.deepEqual(p2[0], { table: 0, seat: 1 });
});

test('parsePlacement rejette les entrées invalides', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  assert.throws(() => core.parsePlacement(lv, '0:0'), /segment invalide/);
  assert.throws(() => core.parsePlacement(lv, '99:0:0'), /hors limites/);
  assert.throws(() => core.parsePlacement(lv, ''), /placement requis/);
});

test('formatPlacement est l\'inverse de parsePlacement (round-trip)', () => {
  const ctx = loadPlan();
  const lv = ctx.PLAN_LEVELS[0];
  const raw = '0:0:0,1:0:1,2:0:2,3:0:3,4:1:0,5:1:1,6:1:2,7:1:3';
  assert.deepEqual(core.parsePlacement(lv, core.formatPlacement(core.parsePlacement(lv, raw))), core.parsePlacement(lv, raw));
});

// ---------- parseScript ----------

test('parseScript parse "durée:cmd+cmd" séparés par ; | ou \\n', () => {
  const segs = core.parseScript('1.0:up; 0.5:up+left; 0.8:; 0.2:gear');
  assert.equal(segs.length, 4);
  assert.deepEqual(segs[0], { dur: 1.0, cmds: ['up'] });
  assert.deepEqual(segs[1], { dur: 0.5, cmds: ['up', 'left'] });
  assert.deepEqual(segs[2], { dur: 0.8, cmds: [] });
  assert.deepEqual(segs[3], { dur: 0.2, cmds: ['gear'] });
  assert.equal(core.parseScript('1.0:up|0.5:down\n0.3:hand').length, 3);
});

test('parseScript rejette commandes/durées invalides et script vide', () => {
  assert.throws(() => core.parseScript('1.0:fly'), /commande inconnue/);
  assert.throws(() => core.parseScript('1.0'), /sans durée/);
  assert.throws(() => core.parseScript(''), /script vide/);
  assert.throws(() => core.parseScript('abc:up'), /durée invalide/);
});

// ---------- seededRandom ----------

test('seededRandom est déterministe (même seed -> même séquence)', () => {
  const r1 = core.seededRandom(42);
  const r2 = core.seededRandom(42);
  for (let i = 0; i < 100; i++) assert.equal(r1(), r2());
  const r3 = core.seededRandom(43);
  const r4 = core.seededRandom(42);
  let diff = false;
  for (let i = 0; i < 10; i++) if (r3() !== r4()) diff = true;
  assert.ok(diff);
});

// ---------- Sauvegarde fichier ----------

test('loadStore/writeStore/readKey/writeKey', () => {
  const f = tmpFile('store');
  try {
    core.writeStore({ 'picbird.catchBird': '{"best":120,"photos":3}' }, f);
    const store = core.loadStore(f);
    assert.deepEqual(core.readKey(store, 'picbird.catchBird'), { best: 120, photos: 3 });
    core.writeKey(store, 'picbird.planDeTable', { done: { 0: 85 } });
    assert.deepEqual(core.readKey(store, 'picbird.planDeTable'), { done: { 0: 85 } });
  } finally { cleanupTmp(f); }
});

test('loadStore renvoie {} si le fichier n\'existe pas', () => {
  assert.deepEqual(core.loadStore(tmpFile('absent')), {});
});

// ---------- Progression ----------

test('status : 4 jeux, tous débloqués, aucun réussi au départ', () => {
  const f = tmpFile('status');
  try {
    const res = core.api.status({ save: f });
    assert.equal(res.jeux.length, 4);
    assert.equal(res.jeux.map((j) => String(j.id)).join(','), 'catch-bird,plan-de-table,parking-panic,cuisto-dingo');
    for (const j of res.jeux) {
      assert.equal(j.unlocked, true);
      assert.equal(j.cleared, false);
    }
  } finally { cleanupTmp(f); }
});

test('catchbirdPhoto enregistre record et photos, seuil à 100', () => {
  const f = tmpFile('cb');
  try {
    const r1 = core.api.catchbirdPhoto({ save: f }, 80);
    assert.equal(r1.best, 80);
    assert.equal(r1.photos, 1);
    assert.equal(r1.reussi, false);
    const r2 = core.api.catchbirdPhoto({ save: f }, 120);
    assert.equal(r2.best, 120);
    assert.equal(r2.reussi, true);
    const r3 = core.api.catchbirdPhoto({ save: f }, 50); // plus faible : record inchangé
    assert.equal(r3.best, 120);
    assert.equal(r3.photos, 3);
    const st = core.api.status({ save: f });
    assert.equal(st.jeux.find((j) => j.id === 'catch-bird').cleared, true);
  } finally { cleanupTmp(f); }
});

test('planValidate enregistre un niveau réussi si ambiance >= seuil', () => {
  const f = tmpFile('plan');
  try {
    const solved = core.api.planSolve({ save: f }, 0, 1);
    assert.ok(solved.reussi, `solve niveau 0: ambiance ${solved.ambiance}, seuil ${solved.seuil}`);
    const res = core.api.planValidate({ save: f }, 0, solved.placement);
    assert.equal(res.success, true);
    assert.ok(res.ambiance >= res.seuil);
    const st = core.api.status({ save: f });
    const plan = st.jeux.find((j) => j.id === 'plan-de-table');
    assert.equal(plan.cleared, false); // 1/3 niveaux
    assert.ok(plan.ratio > 0);
  } finally { cleanupTmp(f); }
});

test('planValidate échoue si placement invalide', () => {
  const f = tmpFile('plan2');
  try {
    const res = core.api.planValidate({ save: f }, 0, '0:0:0,1:0:0');
    assert.equal(res.success, false);
    assert.ok(res.error);
  } finally { cleanupTmp(f); }
});

test('planScore détecte les conflits (ennemis à la même table)', () => {
  const f = tmpFile('score');
  try {
    // 0 et 7 (v=-3) à la même table
    const res = core.api.planScore({ save: f }, 0, '0:0:0,1:1:0,2:1:1,3:1:2,4:1:3,5:0:1,6:0:2,7:0:3');
    assert.equal(res.placementValide, true);
    assert.ok(res.conflicts.some((c) => c.v === -3));
  } finally { cleanupTmp(f); }
});

// ---------- Parking CLI : intégration ----------

test('parkingDrive fait avancer la voiture', () => {
  const f = tmpFile('drive');
  try {
    const res = core.api.parkingDrive({ save: f }, 0, '2.0:up', 1);
    assert.equal(res.index, 0);
    assert.ok(res.time > 0);
    assert.equal(res.niveauReussi, false);
  } finally { cleanupTmp(f); }
});

test('parkingDrive chaîné (state-in) : le temps continue', () => {
  const f = tmpFile('chain');
  const s1 = tmpFile('s1');
  try {
    const r1 = core.api.parkingDrive({ save: f }, 0, '1.0:up', 1);
    fs.writeFileSync(s1, JSON.stringify(r1.simState));
    const r2 = core.api.parkingDrive({ save: f, stateIn: s1 }, 0, '1.0:up', 1);
    assert.ok(r2.time > r1.time, `${r2.time} > ${r1.time}`);
  } finally { cleanupTmp(f, s1); }
});

test('parkingState et parkingLevels renvoient les infos', () => {
  const f = tmpFile('pstate');
  try {
    const st = core.api.parkingState({ save: f }, 0);
    assert.ok(st.name && st.spot && st.player && Array.isArray(st.commandes));
    const lv = core.api.parkingLevels({ save: f });
    assert.equal(lv.niveaux.length, 12);
    assert.equal(lv.needDone, 5);
  } finally { cleanupTmp(f); }
});

// ---------- Export / import ----------

test('save export puis import restaure la progression', () => {
  const f = tmpFile('save');
  const exp = tmpFile('export');
  try {
    core.api.catchbirdPhoto({ save: f }, 120);
    const e = core.api.saveExport({ save: f }, exp);
    assert.equal(e.ok, true);
    assert.ok(e.keys.includes('picbird.catchBird'));
    core.api.saveReset({ save: f });
    assert.equal(core.api.catchbirdStatus({ save: f }).best, 0);
    core.api.saveImport({ save: f }, exp);
    const st = core.api.catchbirdStatus({ save: f });
    assert.equal(st.best, 120);
    assert.equal(st.photos, 1);
  } finally { cleanupTmp(f, exp); }
});
