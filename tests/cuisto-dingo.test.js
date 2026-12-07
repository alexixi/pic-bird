'use strict';

/* Tests Cuisto Dingo — grille, moteur, déterminisme, déplacements.
   Lancer : node --test tests/ */

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCuisto } = require('../cli/test-helpers');

test('cuistoParseGrid trouve les postes et le départ', () => {
  const ctx = loadCuisto();
  const parsed = ctx.cuistoParseGrid(ctx.CUISTO_GRID);
  assert.equal(parsed.w, 10);
  assert.equal(parsed.h, 7);
  const types = parsed.stations.map((s) => s.type);
  assert.equal(types.filter((t) => t === 'reserve').length, 1);
  assert.equal(types.filter((t) => t === 'cut').length, 2);
  assert.equal(types.filter((t) => t === 'fire').length, 2);
  assert.equal(types.filter((t) => t === 'prep').length, 1);
  assert.equal(types.filter((t) => t === 'trash').length, 1);
  assert.equal(types.filter((t) => t === 'counter').length, 1);
  assert.equal(parsed.grid[parsed.start.y][parsed.start.x], '.');
});

test('cuistoIsWall reconnaît murs, postes et hors-grille', () => {
  const ctx = loadCuisto();
  const parsed = ctx.cuistoParseGrid(ctx.CUISTO_GRID);
  assert.equal(ctx.cuistoIsWall(parsed, 0, 0), true);   // '#'
  assert.equal(ctx.cuistoIsWall(parsed, 1, 1), true);   // 'R'
  assert.equal(ctx.cuistoIsWall(parsed, 2, 1), false);  // '.'
  assert.equal(ctx.cuistoIsWall(parsed, -1, 0), true);  // hors grille
});

test('createCuisto démarre une partie cohérente', () => {
  const ctx = loadCuisto({ seed: 1 });
  const game = ctx.createCuisto({ seed: 1 });
  assert.equal(game.state.over, false);
  assert.equal(game.state.score, 0);
  assert.equal(game.state.served, 0);
  assert.equal(game.state.lost, 0);
  assert.equal(game.state.customers.length, 0);
  assert.equal(game.state.stations.length, 8); // 1R + 2C + 2F + 1P + 1T + 1S
});

test('createCuisto est déterministe avec la même seed', () => {
  const ctx = loadCuisto({ seed: 42 });
  const g1 = ctx.createCuisto({ seed: 42 });
  const g2 = ctx.createCuisto({ seed: 42 });
  for (let i = 0; i < 200 && !g1.state.over; i++) {
    g1.step({ wait: 1 });
    g2.step({ wait: 1 });
  }
  assert.equal(g1.state.tick, g2.state.tick);
  assert.equal(g1.state.customers.length, g2.state.customers.length);
  assert.equal(g1.state.score, g2.state.score);
});

test('11 ingrédients, 7 recettes valides, keymap cohérente', () => {
  const ctx = loadCuisto();
  assert.equal(Object.keys(ctx.CUISTO_INGREDIENTS).length, 11);
  assert.equal(ctx.CUISTO_RECIPES.length, 7);
  for (const r of ctx.CUISTO_RECIPES) {
    assert.ok(r.id && r.nom && r.prix > 0 && r.parts.length > 0);
    for (const p of r.parts) {
      assert.ok(['raw', 'cut', 'cook'].includes(p.type));
      assert.ok(ctx.CUISTO_INGREDIENTS[p.item], `ingrédient inconnu: ${p.item}`);
    }
  }
  assert.equal(Object.keys(ctx.CUISTO_KEYMAP).length, 11);
  assert.equal(ctx.CUISTO_KEYMAP['1'], 'salade');
  assert.equal(ctx.CUISTO_KEYMAP['a'], 'riz');
});

test('le joueur peut se déplacer depuis le départ', () => {
  const ctx = loadCuisto({ seed: 1 });
  const game = ctx.createCuisto({ seed: 1 });
  const x0 = game.state.player.x;
  const y0 = game.state.player.y;
  let moved = false;
  for (const dir of ['up', 'down', 'left', 'right']) {
    game.step({ move: dir });
    if (game.state.player.x !== x0 || game.state.player.y !== y0) { moved = true; break; }
  }
  assert.ok(moved);
});

test('le joueur ne traverse pas les murs', () => {
  const ctx = loadCuisto({ seed: 1 });
  const game = ctx.createCuisto({ seed: 1 });
  for (let i = 0; i < 20; i++) {
    game.step({ move: 'up' });
    game.step({ move: 'left' });
  }
  const parsed = ctx.cuistoParseGrid(ctx.CUISTO_GRID);
  assert.ok(game.state.player.x >= 0 && game.state.player.y >= 0);
  assert.ok(game.state.player.x < parsed.w && game.state.player.y < parsed.h);
});
