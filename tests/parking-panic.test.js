'use strict';

/* Tests Parking Panic — moteur (physique, collisions, détection place),
   simulation autonome, niveaux, trafic, déterminisme.
   Lancer : node --test tests/ */

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadParking, runIn } = require('../cli/test-helpers');

// ---------- Engine : voiture et physique ----------

test('makeCar initialise correctement', () => {
  const ctx = loadParking();
  const car = ctx.createSim(ctx.PARKING_LEVELS[0]).player;
  assert.equal(car.speed, 0);
  assert.equal(car.steer, 0);
  assert.equal(car.gear, 1);
  assert.equal(car.L, ctx.CAR_SPECS.citadine.L);
  assert.equal(car.W, ctx.CAR_SPECS.citadine.W);
});

test('stepCar accélère avec up et respecte la vitesse max', () => {
  const ctx = loadParking();
  const lv = ctx.PARKING_LEVELS[0];
  const sim = ctx.createSim(lv);
  const spec = ctx.CAR_SPECS[lv.car];
  sim.inp.up = true;
  for (let k = 0; k < 600; k++) sim.step(1 / 60);
  assert.ok(sim.player.speed > 0);
  assert.ok(sim.player.speed <= spec.maxF + 0.01, `${sim.player.speed} > maxF ${spec.maxF}`);
});

test('stepCar freine avec down', () => {
  const ctx = loadParking();
  const sim = ctx.createSim(ctx.PARKING_LEVELS[0]);
  sim.inp.up = true;
  for (let k = 0; k < 300; k++) sim.step(1 / 60);
  const before = sim.player.speed;
  assert.ok(before > 10);
  sim.inp.up = false;
  sim.inp.down = true;
  for (let k = 0; k < 300; k++) sim.step(1 / 60);
  assert.ok(sim.player.speed < before);
  assert.ok(Math.abs(sim.player.speed) < 1, `résiduelle ${sim.player.speed}`);
});

test('stepCar frein à main réduit fortement la vitesse', () => {
  const ctx = loadParking();
  const sim = ctx.createSim(ctx.PARKING_LEVELS[0]);
  sim.inp.up = true;
  for (let k = 0; k < 200; k++) sim.step(1 / 60);
  const before = sim.player.speed;
  sim.inp.up = false;
  sim.inp.hand = true;
  for (let k = 0; k < 60; k++) sim.step(1 / 60);
  assert.ok(Math.abs(sim.player.speed) < before * 0.1);
});

test('stepCar tourne à droite avec right (angle augmente, sens horaire)', () => {
  const ctx = loadParking();
  const sim = ctx.createSim(ctx.PARKING_LEVELS[0]);
  sim.inp.up = true;
  sim.inp.right = true;
  const a0 = sim.player.angle;
  for (let k = 0; k < 120; k++) sim.step(1 / 60);
  assert.ok(sim.player.angle > a0, `${sim.player.angle} devrait > ${a0}`);
});

// ---------- Engine : collisions OBB ----------

test('obbCorners renvoie 4 coins cohérents', () => {
  const ctx = loadParking();
  const pts = runIn(ctx, 'obbCorners({ x: 100, y: 200, angle: 0, L: 42, W: 20 })');
  assert.equal(pts.length, 4);
  assert.ok(Math.abs(pts[0].x - 79) < 1e-9 && Math.abs(pts[0].y - 190) < 1e-9);
  assert.ok(Math.abs(pts[2].x - 121) < 1e-9 && Math.abs(pts[2].y - 210) < 1e-9);
});

test('satCollide détecte deux voitures qui se chevauchent', () => {
  const ctx = loadParking();
  const res = runIn(ctx, 'satCollide({x:100,y:100,angle:0,L:42,W:20}, {x:110,y:100,angle:0,L:42,W:20})');
  assert.ok(res !== null);
  assert.ok(res.depth > 0);
});

test('satCollide renvoie null pour deux voitures éloignées', () => {
  const ctx = loadParking();
  const res = runIn(ctx, 'satCollide({x:0,y:0,angle:0,L:42,W:20}, {x:500,y:500,angle:0,L:42,W:20})');
  assert.equal(res, null);
});

// ---------- Engine : détection de stationnement ----------

test('canPark : voiture bien placée -> true', () => {
  const ctx = loadParking();
  const lv = ctx.PARKING_LEVELS[0];
  const spot = lv.spots[lv.target];
  const res = runIn(ctx, `canPark({x:${spot.x},y:${spot.y},angle:${spot.angle},speed:0,L:42,W:20}, ${JSON.stringify(spot)})`);
  assert.equal(res, true);
});

test('canPark : voiture en mouvement -> false', () => {
  const ctx = loadParking();
  const lv = ctx.PARKING_LEVELS[0];
  const spot = lv.spots[lv.target];
  const res = runIn(ctx, `canPark({x:${spot.x},y:${spot.y},angle:${spot.angle},speed:50,L:42,W:20}, ${JSON.stringify(spot)})`);
  assert.equal(res, false);
});

test('canPark : voiture trop tournée -> false', () => {
  const ctx = loadParking();
  const lv = ctx.PARKING_LEVELS[0];
  const spot = lv.spots[lv.target];
  const res = runIn(ctx, `canPark({x:${spot.x},y:${spot.y},angle:${spot.angle + 1.0},speed:0,L:42,W:20}, ${JSON.stringify(spot)})`);
  assert.equal(res, false);
});

test('canPark : nez ou cul indifférent (angle + PI accepté)', () => {
  const ctx = loadParking();
  const lv = ctx.PARKING_LEVELS[0];
  const spot = lv.spots[lv.target];
  const res = runIn(ctx, `canPark({x:${spot.x},y:${spot.y},angle:${spot.angle + Math.PI},speed:0,L:42,W:20}, ${JSON.stringify(spot)})`);
  assert.equal(res, true);
});

test('canPark : voiture hors de la place -> false', () => {
  const ctx = loadParking();
  const lv = ctx.PARKING_LEVELS[0];
  const spot = lv.spots[lv.target];
  const res = runIn(ctx, `canPark({x:${spot.x + 500},y:${spot.y},angle:${spot.angle},speed:0,L:42,W:20}, ${JSON.stringify(spot)})`);
  assert.equal(res, false);
});

test('angleNorm ramène dans [-PI, PI]', () => {
  const ctx = loadParking();
  assert.ok(Math.abs(runIn(ctx, 'angleNorm(3*Math.PI)') - Math.PI) < 1e-9);
  assert.ok(Math.abs(runIn(ctx, 'angleNorm(-3*Math.PI)') + Math.PI) < 1e-9);
  assert.ok(Math.abs(runIn(ctx, 'angleNorm(0.5)') - 0.5) < 1e-9);
});

test('collideStatic détecte un impact contre un mur', () => {
  const ctx = loadParking();
  const lv = ctx.PARKING_LEVELS[0];
  const impact = runIn(ctx, `collideStatic({x:650,y:-10,angle:0,speed:100,L:42,W:20}, ${JSON.stringify(lv)})`);
  assert.ok(impact > 0);
});

// ---------- Sim : boucle autonome ----------

test('createSim initialise correctement', () => {
  const ctx = loadParking();
  const lv = ctx.PARKING_LEVELS[0];
  const sim = ctx.createSim(lv);
  assert.equal(sim.playing, true);
  assert.equal(sim.success, false);
  assert.equal(sim.time, 0);
  assert.equal(sim.shocks, 0);
  assert.equal(sim.spot, lv.spots[lv.target]);
});

test('sim.step avance le temps ; sans playing ne fait rien', () => {
  const ctx = loadParking();
  const sim = ctx.createSim(ctx.PARKING_LEVELS[0]);
  sim.step(1 / 60);
  assert.ok(Math.abs(sim.time - 1 / 60) < 1e-9);
  sim.playing = false;
  const events = sim.step(1 / 60);
  assert.equal(events.length, 0);
});

test('toggleGear bascule AV/AR à l\'arrêt, refuse si roulant', () => {
  const ctx = loadParking();
  const sim = ctx.createSim(ctx.PARKING_LEVELS[0]);
  assert.equal(sim.toggleGear(), true);
  assert.equal(sim.player.gear, -1);
  assert.equal(sim.toggleGear(), true);
  assert.equal(sim.player.gear, 1);
  sim.player.speed = 50;
  assert.equal(sim.toggleGear(), false);
});

test('sim.clone produit une copie indépendante', () => {
  const ctx = loadParking();
  const sim = ctx.createSim(ctx.PARKING_LEVELS[0]);
  sim.inp.up = true;
  for (let k = 0; k < 60; k++) sim.step(1 / 60);
  const copy = sim.clone();
  assert.equal(copy.time, sim.time);
  copy.player.x += 100;
  copy.time += 10;
  assert.notEqual(copy.player.x, sim.player.x);
  assert.notEqual(copy.time, sim.time);
});

test('sim.score inclut les pénalités de chocs', () => {
  const ctx = loadParking();
  const sim = ctx.createSim(ctx.PARKING_LEVELS[0]);
  sim.time = 10;
  sim.shocks = 2;
  assert.equal(sim.score(), 14); // 10 + 2*2
});

test('sim.success se déclenche après 1s dans la place', () => {
  const ctx = loadParking();
  const lv = ctx.PARKING_LEVELS[0];
  const sim = ctx.createSim(lv);
  const spot = lv.spots[lv.target];
  sim.player.x = spot.x;
  sim.player.y = spot.y;
  sim.player.angle = spot.angle;
  sim.player.speed = 0;
  let successEvent = null;
  for (let k = 0; k < 90 && sim.playing; k++) {
    for (const e of sim.step(1 / 60)) if (e.type === 'success') successEvent = e;
  }
  assert.equal(sim.success, true);
  assert.equal(sim.playing, false);
  assert.ok(successEvent !== null);
});

// ---------- Niveaux et voitures ----------

test('8 niveaux cohérents', () => {
  const ctx = loadParking();
  assert.equal(ctx.PARKING_LEVELS.length, 8);
  for (const lv of ctx.PARKING_LEVELS) {
    assert.ok(lv.world && lv.world.w > 0 && lv.world.h > 0, `"${lv.name}"`);
    assert.ok(ctx.CAR_SPECS[lv.car], `voiture "${lv.car}"`);
    assert.ok(lv.start && typeof lv.start.x === 'number');
    assert.ok(lv.spots.length > 0 && lv.target >= 0 && lv.target < lv.spots.length);
    assert.ok(Array.isArray(lv.parked) && Array.isArray(lv.traffic));
  }
});

test('4 voitures avec maniabilité décroissante', () => {
  const ctx = loadParking();
  const s = ctx.CAR_SPECS;
  assert.equal(Object.keys(s).length, 4);
  assert.ok(s.citadine.accel > s.utilitaire.accel);
  assert.ok(s.citadine.maxSteer > s.utilitaire.maxSteer);
  assert.ok(s.citadine.L < s.utilitaire.L);
  for (const k of Object.keys(s)) {
    assert.ok(s[k].maxF > 0 && s[k].maxR > 0 && s[k].brake > 0 && s[k].accel > 0);
  }
});

// ---------- Trafic ----------

test('makeTraffic place la voiture sur le chemin', () => {
  const ctx = loadParking();
  const def = { path: [[0, 0], [1000, 0]], speed: 100, loop: false, phase: 0.5, spec: 'citadine' };
  const t = runIn(ctx, `makeTraffic(${JSON.stringify(def)})`);
  assert.ok(Math.abs(t.x - 500) < 1, `x=${t.x}`);
  assert.ok(Math.abs(t.y) < 1e-9);
  assert.equal(t.active, true);
});

test('updateTraffic fait avancer puis désactive en bout de route', () => {
  const ctx = loadParking();
  const def = { path: [[0, 0], [100, 0]], speed: 200, loop: false, gap: 1, phase: 0, spec: 'citadine' };
  // On stocke la voiture dans le contexte pour garder la référence
  ctx.__t = runIn(ctx, `makeTraffic(${JSON.stringify(def)})`);
  const x0 = ctx.__t.x;
  runIn(ctx, 'updateTraffic(__t, 0.1, null)');
  assert.ok(ctx.__t.x > x0, `x=${ctx.__t.x} devrait > ${x0}`);
  for (let k = 0; k < 100 && ctx.__t.active; k++) {
    runIn(ctx, 'updateTraffic(__t, 0.1, null)');
  }
  assert.equal(ctx.__t.active, false, 'inactive en bout de route');
});

// ---------- Déterminisme ----------

test('simulation déterministe avec le même seed', () => {
  const runOnce = (seed) => {
    const ctx = loadParking({ seed });
    const sim = ctx.createSim(ctx.PARKING_LEVELS[0]);
    sim.inp.up = true;
    for (let k = 0; k < 300; k++) sim.step(1 / 60);
    return { x: sim.player.x, y: sim.player.y, speed: sim.player.speed, time: sim.time };
  };
  assert.deepEqual(runOnce(7), runOnce(7));
});
