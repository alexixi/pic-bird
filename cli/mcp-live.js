#!/usr/bin/env node
'use strict';

/* ============================================================
   mcp-live.js — voir les parties se jouer en direct quand un
   agent joue via MCP (cli/mcp.js).

   Le serveur lit le journal mcp-activity.jsonl (rempli par mcp.js),
   rejoue chaque appel picbird_* contre les vrais moteurs (core.js)
   pour produire des frames, et sert une page web qui les anime :

     GET /               -> page de visualisation (cli/mcp-live.html)
     GET /api/activity   -> entrées du journal (avec index stable)
     GET /api/replay?i=N -> frames du replay de l'appel d'index N

   Usage : node cli/mcp-live.js [--port 8766] [--log mcp-activity.jsonl]
   Puis ouvrir http://localhost:8766 — la page poll /api/activity :
   chaque nouvel appel d'un agent y est rejoué automatiquement (LIVE).
   ============================================================ */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const core = require('./core');

const ROOT = core.ROOT;

// --- args ---
const argv = process.argv.slice(2);
let PORT = 8766;
let LOG = process.env.PICBIRD_MCP_LOG && process.env.PICBIRD_MCP_LOG !== 'off'
  ? process.env.PICBIRD_MCP_LOG
  : path.join(ROOT, 'mcp-activity.jsonl');
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--port') PORT = parseInt(argv[++i], 10);
  else if (argv[i] === '--log') LOG = path.resolve(argv[++i]);
}

// Sauvegarde jetable pour les replays (ne touche pas à la vraie save)
const TMP_SAVE = path.join(os.tmpdir(), 'picbird-mcp-live-replay.json');

// ---------- journal ----------
function readLog() {
  const entries = [];
  let raw = '';
  try { raw = fs.readFileSync(LOG, 'utf8'); } catch (e) { return entries; }
  for (const line of raw.split('\n')) {
    const l = line.trim();
    if (!l) continue;
    try { entries.push(JSON.parse(l)); } catch (e) { /* ligne illisible */ }
  }
  return entries;
}

// ---------- replay des appels (frames) ----------

function replayParking(entry, a) {
  const seed = a.seed == null ? 1 : a.seed;
  const ctx = core.loadParking({ store: core.loadStore(TMP_SAVE), seed });
  const lv = ctx.PARKING_LEVELS[a.level];
  if (!lv) throw new Error('Niveau inconnu: ' + a.level);
  const sim = ctx.createSim(lv);
  const segs = core.parseScript(a.script);
  const meta = {
    level: a.level, name: lv.name,
    world: lv.world, start: lv.start, spot: sim.spot, parked: lv.parked,
    blocks: lv.blocks || [],
    car: lv.car, carNom: ctx.CAR_SPECS[lv.car].nom, L: sim.player.L, W: sim.player.W
  };
  const frames = [];
  let t = 0;
  const push = () => frames.push({
    t: Math.round(t * 100) / 100,
    x: Math.round(sim.player.x * 10) / 10,
    y: Math.round(sim.player.y * 10) / 10,
    angle: Math.round(sim.player.angle * 1000) / 1000,
    speed: Math.round(sim.player.speed * 10) / 10,
    gear: sim.player.gear, shocks: sim.shocks,
    parkT: Math.round(sim.parkT * 100) / 100,
    playing: sim.playing, success: sim.success,
    traffic: sim.traffic.filter((tr) => tr.active !== false)
      .map((tr) => ({ x: Math.round(tr.x), y: Math.round(tr.y), angle: Math.round(tr.angle * 100) / 100 })),
    peds: (sim.pedestrians || []).filter((p) => p.active !== false)
      .map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), angle: Math.round(p.angle * 100) / 100, scared: p.scared > 0 }))
  });
  for (const seg of segs) {
    if (!sim.playing) break;
    if (seg.cmds.includes('gear')) sim.toggleGear();
    const inp = {
      up: seg.cmds.includes('up'), down: seg.cmds.includes('down'),
      left: seg.cmds.includes('left'), right: seg.cmds.includes('right'),
      hand: seg.cmds.includes('hand')
    };
    const steps = Math.max(1, Math.round(seg.dur / core.SIM_DT));
    for (let k = 0; k < steps && sim.playing; k++) {
      Object.assign(sim.inp, inp);
      sim.step(core.SIM_DT);
      t += core.SIM_DT;
      if (k % 3 === 0 || sim.success || !sim.playing) push();
    }
  }
  push();
  return {
    kind: 'parking', tool: entry.tool, ts: entry.ts, durationMs: entry.durationMs,
    meta, frames,
    result: {
      success: sim.success, shocks: sim.shocks,
      time: Math.round(sim.time * 100) / 100,
      score: sim.success ? sim.score() : null
    }
  };
}

function replayPlan(entry, a) {
  const ctx = core.loadPlan({});
  const lv = ctx.PLAN_LEVELS[a.level];
  if (!lv) throw new Error('Niveau inconnu: ' + a.level);
  const placement = core.parsePlacement(lv, a.placement);
  const frames = [];
  for (let g = 0; g < lv.guests.length; g++) {
    const partial = placement.map((p, k) => (k <= g ? p : null));
    const sc = ctx.planComputeScore(lv, partial);
    frames.push({
      placed: g + 1, guest: lv.guests[g],
      table: placement[g] ? placement[g].table : null,
      seat: placement[g] ? placement[g].seat : null,
      ambiance: sc.ambiance, conflicts: sc.conflicts
    });
  }
  const final = ctx.planComputeScore(lv, placement);
  return {
    kind: 'plan', tool: entry.tool, ts: entry.ts, durationMs: entry.durationMs,
    meta: {
      level: a.level, name: lv.name, tables: lv.tables, seats: lv.seats,
      seuil: lv.seuil, guests: lv.guests, relations: lv.relations
    },
    frames,
    result: { ambiance: final.ambiance, seuil: lv.seuil, reussi: final.ambiance >= lv.seuil, conflicts: final.conflicts, happy: final.happy }
  };
}

function cuistoFrame(game) {
  const st = game.state;
  return {
    tick: st.tick, time: Math.round(st.time * 10) / 10, over: st.over, score: st.score,
    player: { x: st.player.x, y: st.player.y, carrying: st.player.carrying },
    stations: st.stations.map((s) => ({
      id: s.id, type: s.type, x: s.x, y: s.y, state: s.state, item: s.item,
      progress: Math.round((s.progress || 0) * 100) / 100
    })),
    customers: st.customers.map((c) => ({
      id: c.id, patience: Math.round(c.patience * 10) / 10, maxPatience: c.maxPatience, order: c.order.slice()
    })),
    events: (st.events || []).slice()
  };
}

function cuistoMeta(ctx) {
  return {
    grid: ctx.CUISTO_GRID,
    recettes: ctx.CUISTO_RECIPES.map((r) => ({ id: r.id, nom: r.nom, emoji: r.emoji }))
  };
}

function replayCuisto(entry, a) {
  const { game, ctx } = core.api.cuistoStart({}, a.seed);
  const actions = core.api.parseCuistoScript(a.script);
  const frames = [];
  const snap = () => frames.push(cuistoFrame(game));
  for (const act of actions) {
    if (act.wait) {
      for (let k = 0; k < act.wait && !game.state.over; k++) {
        game.step({ wait: 1 });
        if (k % 5 === 0) snap();
      }
    } else {
      game.step(act);
    }
    snap();
    if (game.state.over) break;
  }
  if (!frames.length || !frames[frames.length - 1].over) snap();
  return {
    kind: 'cuisto', tool: entry.tool, ts: entry.ts, durationMs: entry.durationMs,
    meta: cuistoMeta(ctx), frames,
    result: { over: game.state.over, score: game.state.score, time: Math.round(game.state.time * 10) / 10, ticks: game.state.tick }
  };
}

function replayCuistoAuto(entry, a) {
  const { game, ctx } = core.api.cuistoStart({}, a.seed);
  const maxTicks = Math.floor((a.maxTime || 300) / ctx.CUISTO_TIMING.DT);
  const frames = [];
  let ticks = 0;
  while (!game.state.over && ticks < maxTicks) {
    game.step(ctx.cuistoBotAction(game));
    ticks++;
    if (ticks % 4 === 0) frames.push(cuistoFrame(game));
  }
  frames.push(cuistoFrame(game));
  return {
    kind: 'cuisto', tool: entry.tool, ts: entry.ts, durationMs: entry.durationMs,
    meta: cuistoMeta(ctx), frames,
    result: { over: game.state.over, score: game.state.score, time: Math.round(game.state.time * 10) / 10, ticks }
  };
}

function replayCall(entry) {
  if (!entry || entry.event !== 'call') {
    return { kind: 'info', tool: entry && entry.event, ts: entry && entry.ts };
  }
  if (entry.ok === false) {
    return { kind: 'error', tool: entry.tool, ts: entry.ts, error: entry.error, args: entry.args };
  }
  const a = entry.args || {};
  try {
    switch (entry.tool) {
      case 'picbird_parking_drive': return replayParking(entry, a);
      case 'picbird_plan_validate':
      case 'picbird_plan_score': return replayPlan(entry, a);
      case 'picbird_cuisto_play': return replayCuisto(entry, a);
      case 'picbird_cuisto_auto': return replayCuistoAuto(entry, a);
      case 'picbird_catchbird_photo':
        return { kind: 'photo', tool: entry.tool, ts: entry.ts, durationMs: entry.durationMs, score: a.score };
      default:
        return { kind: 'info', tool: entry.tool, ts: entry.ts, durationMs: entry.durationMs, args: a };
    }
  } catch (e) {
    return { kind: 'error', tool: entry.tool, ts: entry.ts, error: e.message, args: a };
  }
}

// ---------- HTTP ----------
const replayCache = new Map();
const PAGE = path.join(__dirname, 'mcp-live.html');

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/' || u.pathname === '/index.html') {
    try {
      const html = fs.readFileSync(PAGE, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Page introuvable: ' + PAGE);
    }
    return;
  }
  if (u.pathname === '/api/activity') {
    const entries = readLog();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      log: LOG,
      count: entries.length,
      entries: entries.map((e, i) => Object.assign({ i }, e))
    }));
    return;
  }
  if (u.pathname === '/api/replay') {
    const i = parseInt(u.searchParams.get('i'), 10);
    const entries = readLog();
    const entry = entries[i];
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'index inconnu: ' + i }));
      return;
    }
    if (!replayCache.has(i)) replayCache.set(i, replayCall(entry));
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(replayCache.get(i)));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404');
});

server.listen(PORT, () => {
  console.log('Pic\'Bird MCP live — http://localhost:' + PORT);
  console.log('Journal surveillé : ' + LOG + ' (rempli automatiquement par cli/mcp.js quand un agent joue)');
  console.log('Astuce : dans un autre terminal, lancez un agent MCP, ex. : node cli/agent-demo.js ou votre client MCP sur node cli/mcp.js');
});
