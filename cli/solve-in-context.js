'use strict';

/* ============================================================
   Recherche de trajectoire Parking Panic — exécuté DANS le
   contexte vm du jeu (chargé après engine/sim par cli/core.js),
   pour que la boucle de recherche ne paie pas de passage de
   frontière Node<->vm à chaque pas de simulation.
   ============================================================ */

function __angleNorm(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

// Coût d'une sim par rapport à la place cible : somme des dépassements
// des 4 coins de la voiture hors du rectangle de la place (0 si dedans),
// puis alignement et vitesse ne comptent que quand on est dedans/presque.
function __parkCost(sim, spot) {
  if (sim.success) return -1e9 + sim.score();
  const p = sim.player;
  const co = Math.cos(-spot.angle), si = Math.sin(-spot.angle);
  const co2 = Math.cos(p.angle), si2 = Math.sin(p.angle);
  const hl = p.L / 2, hw = p.W / 2;
  let outside = 0;
  const corners = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]];
  for (const c of corners) {
    const wx = p.x + c[0] * co2 - c[1] * si2;
    const wy = p.y + c[0] * si2 + c[1] * co2;
    const dx = wx - spot.x, dy = wy - spot.y;
    const lx = dx * co - dy * si, ly = dx * si + dy * co;
    outside += Math.max(0, Math.abs(lx) - spot.w / 2) + Math.max(0, Math.abs(ly) - spot.h / 2);
  }
  let da = Math.abs(__angleNorm(p.angle - spot.angle));
  if (Math.abs(da - Math.PI) < da) da = Math.abs(da - Math.PI);
  return outside * 5
    + da * (outside < 60 ? 20 : 4)
    + Math.abs(p.speed) * (outside < 60 ? 3 : 0.05)
    + sim.shocks * 30 - sim.parkT * 500;
}

// Beam search : à chaque segment de SEG secondes, chaque sim du faisceau
// essaie un vocabulaire de commandes ; on garde les beamN meilleures.
// o : { beam, seg, dt, maxTime }
function __parkingSolve(levelIdx, o) {
  o = o || {};
  const lv = PARKING_LEVELS[levelIdx];
  if (!lv) throw new Error('Niveau inconnu: ' + levelIdx);
  const spot = lv.spots[lv.target];
  const SEG = o.seg || 0.25;
  const DT = o.dt || 1 / 20;
  const beamN = o.beam || 20;
  const maxSegs = Math.floor((o.maxTime || 60) / SEG);
  const CMDS = [
    [], ['up'], ['down'], ['hand'],
    ['up', 'left'], ['up', 'right'], ['down', 'left'], ['down', 'right'],
    ['left'], ['right'], ['gear', 'up'], ['gear']
  ];
  let beam = [createSim(lv)];
  let best = beam[0];
  for (let it = 0; it < maxSegs && !best.success; it++) {
    const cand = [];
    for (const s of beam) {
      for (const cmds of CMDS) {
        const c = s.clone();
        if (cmds.includes('gear')) c.toggleGear();
        const inp = {
          up: cmds.includes('up'), down: cmds.includes('down'),
          left: cmds.includes('left'), right: cmds.includes('right'),
          hand: cmds.includes('hand')
        };
        const steps = Math.max(1, Math.round(SEG / DT));
        for (let k = 0; k < steps && c.playing; k++) {
          c.inp.up = inp.up; c.inp.down = inp.down; c.inp.left = inp.left;
          c.inp.right = inp.right; c.inp.hand = inp.hand;
          c.step(DT);
        }
        c.path.push(SEG + ':' + (cmds.join('+') || ''));
        cand.push(c);
      }
    }
    cand.sort((a, b) => __parkCost(a, spot) - __parkCost(b, spot));
    beam = cand.slice(0, beamN);
    if (__parkCost(beam[0], spot) < __parkCost(best, spot)) best = beam[0];
    if (beam[0].success) { best = beam[0]; break; }
  }
  return {
    success: best.success,
    script: best.path.join('; '),
    time: best.time,
    shocks: best.shocks,
    player: { x: best.player.x, y: best.player.y, angle: best.player.angle, speed: best.player.speed, gear: best.player.gear },
    spot: spot
  };
}

// ---------- Pilote automatique (pure pursuit sur waypoints) ----------
// Chemin : départ -> point d'approche "derrière" la place (côté opposé au
// nez, la voiture peut finir dans les deux sens) -> centre de la place.
// Génère un script de commandes, le joue sur la sim, renvoie le résultat.
function __autopilot(levelIdx, o) {
  o = o || {};
  const lv = PARKING_LEVELS[levelIdx];
  if (!lv) throw new Error('Niveau inconnu: ' + levelIdx);
  const spot = lv.spots[lv.target];
  const back = o.back || 140;
  const dir = { x: Math.cos(spot.angle), y: Math.sin(spot.angle) };
  const perp = { x: -dir.y, y: dir.x };
  const start = { x: lv.start.x, y: lv.start.y };
  const spotC = { x: spot.x, y: spot.y };
  // candidats de point d'approche W1 + coût = virage à l'arrivée au waypoint
  const horizontal = Math.abs(dir.x) > 0.7; // place horizontale -> créneau (marche arrière)
  const cands = [];
  if (horizontal) {
    // place horizontale = créneau : on se gare en marche arrière depuis la chaussée
    const side = o.side || 85;
    cands.push({ W: { x: spot.x + dir.x * back + perp.x * side, y: spot.y + dir.y * back + perp.y * side }, reverse: true, tag: 'creneau' });
  } else {
    cands.push({ W: { x: spot.x + dir.x * back, y: spot.y + dir.y * back }, reverse: false, tag: 'derriere' });
    cands.push({ W: { x: spot.x - dir.x * back, y: spot.y - dir.y * back }, reverse: false, tag: 'devant' });
  }
  for (const c of cands) {
    const d1 = Math.atan2(c.W.y - start.y, c.W.x - start.x);
    const d2 = Math.atan2(spotC.y - c.W.y, spotC.x - c.W.x);
    c.cost = Math.abs(__angleNorm(d2 - d1)) + Math.abs(__angleNorm(d1 - lv.start.angle)) * 0.5;
    if (c.reverse) c.cost += 0.8; // la marche arrière est un plan B
  }
  cands.sort((a, b) => a.cost - b.cost);
  const chosen = cands[0];
  const path = [start, chosen.W, spotC];
  const sim = createSim(lv);
  const DT = 1 / 60;
  const LOOK = o.look || 50;
  const maxSteps = Math.round((o.maxTime || 60) / DT);
  const script = [];
  let segCmds = null, segT = 0;
  const flush = () => {
    if (segCmds && segCmds.length) script.push(segT.toFixed(2) + ':' + segCmds.join('+'));
    else if (segT > 0) script.push(segT.toFixed(2) + ':');
    segCmds = null; segT = 0;
  };

  let phase = 0; // manœuvre de créneau : 0 recul braqué, 1 contre-braquage, 2 centrage
  for (let step = 0; step < maxSteps && sim.playing; step++) {
    const p = sim.player;
    // point du chemin le plus proche de la voiture
    let bestI = 0, bestD = Infinity, proj = null;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      const abx = b.x - a.x, aby = b.y - a.y;
      const len2 = abx * abx + aby * aby || 1;
      let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2;
      t = Math.max(0, Math.min(1, t));
      const qx = a.x + abx * t, qy = a.y + aby * t;
      const d = Math.hypot(p.x - qx, p.y - qy);
      if (d < bestD) { bestD = d; bestI = i; proj = { x: qx, y: qy, t, i }; }
    }
    // point visé à LOOK unités devant la projection sur le chemin
    let target = path[path.length - 1];
    let remaining = LOOK;
    let cur = proj;
    for (let i = proj.i; i < path.length - 1; i++) {
      const a = i === proj.i ? proj : path[i];
      const b = path[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (segLen <= remaining) { remaining -= segLen; cur = b; }
      else { const f = remaining / segLen; target = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }; remaining = 0; break; }
    }
    const dist = Math.hypot(target.x - p.x, target.y - p.y);
    const distSpot = Math.hypot(spot.x - p.x, spot.y - p.y);
    if (distSpot < 100) target = { x: spot.x, y: spot.y }; // approche finale : viser la place
    // créneau : s'arrêter devant la place, passer en AR, reculer dedans
    const wantReverse = chosen.reverse && distSpot < back + 60;
    const culX = p.x - Math.cos(p.angle) * p.L / 2, culY = p.y - Math.sin(p.angle) * p.L / 2;
    const distCul = Math.hypot(spot.x - culX, spot.y - culY);
    const cmds = [];
    const speed = Math.abs(p.speed);
    // cap du nez pour que le cul aille vers la place (la place est côté -perp de W1)
    const anglePlace = Math.atan2(perp.y, perp.x);
    const dCap = __angleNorm(Math.atan2(target.y - p.y, target.x - p.x) - p.angle);

    if (wantReverse && p.gear > 0) {
      if (speed > 6) cmds.push('down');
      else cmds.push('gear'); // bascule AR à l'arrêt
    } else if (wantReverse && p.gear < 0) {
      // manœuvre de créneau en 3 phases (en AR le volant est inversé : e>0 -> left)
      const ePlace = __angleNorm(anglePlace - p.angle);
      const e0 = Math.abs(__angleNorm(p.angle - spot.angle));
      const ePi = Math.abs(__angleNorm(p.angle - spot.angle - Math.PI));
      if (phase === 0) {
        // recul braqué vers la place jusqu'à ce que le nez soit bien tourné
        if (Math.abs(ePlace) < 0.5 || distCul < 55) phase = 1;
        if (speed < 60) cmds.push('up');
        cmds.push(ePlace > 0 ? 'left' : 'right');
      } else if (phase === 1) {
        // contre-braquage : ramener le nez dans l'axe de la place
        const cible = e0 <= ePi ? spot.angle : __angleNorm(spot.angle + Math.PI);
        const e = __angleNorm(cible - p.angle);
        if (Math.abs(e) < 0.18) phase = 2;
        if (distCul > 14) { if (speed < 50) cmds.push('up'); else cmds.push('down'); }
        else if (speed > 6) cmds.push('down');
        cmds.push(e > 0 ? 'left' : 'right');
      } else {
        // centrage fin : viser le centre de la place avec le cul
        const desired = Math.atan2(spot.y - culY, spot.x - culX) + Math.PI;
        const dc = __angleNorm(desired - p.angle);
        if (distCul > 9) { if (speed < 30) cmds.push('up'); else cmds.push('down'); }
        else if (speed > 5) cmds.push('down');
        if (dc > 0.08) cmds.push('left');
        else if (dc < -0.08) cmds.push('right');
      }
      if (distCul < 7 && speed < 25) cmds.push('hand');
    } else if (Math.abs(dCap) > 0.6) {
      if (speed > 35) cmds.push('down');
      else cmds.push('up');
    } else if (distSpot < 90) {
      if (distSpot > 10) { if (speed < 55) cmds.push('up'); else cmds.push('down'); }
      else if (speed > 8) cmds.push('down');
    } else if (dist > 14) cmds.push('up');
    else if (speed > 40) cmds.push('down');
    // volant (hors manœuvre de créneau, gérée par les phases) ; en AR il est inversé
    if (!wantReverse || p.gear > 0) {
      if (p.gear > 0) {
        if (dCap > 0.08) cmds.push('right');
        else if (dCap < -0.08) cmds.push('left');
      } else {
        if (dCap > 0.08) cmds.push('left');
        else if (dCap < -0.08) cmds.push('right');
      }
    }
    if (!wantReverse && distSpot < 8 && speed < 40) cmds.push('hand');
    // enregistrer le segment si les commandes changent
    const key = cmds.slice().sort().join('+');
    if (!segCmds || segCmds.slice().sort().join('+') !== key) {
      flush();
      segCmds = cmds.slice();
      segT = 0;
    }
    segT += DT;
    if (cmds.includes('gear')) sim.toggleGear();
    sim.inp.up = cmds.includes('up');
    sim.inp.down = cmds.includes('down');
    sim.inp.left = cmds.includes('left');
    sim.inp.right = cmds.includes('right');
    sim.inp.hand = cmds.includes('hand');
    sim.step(DT);
  }
  flush();
  return {
    success: sim.success,
    script: script.join('; '),
    time: sim.time,
    shocks: sim.shocks,
    parkT: sim.parkT,
    player: { x: sim.player.x, y: sim.player.y, angle: sim.player.angle, speed: sim.player.speed, gear: sim.player.gear },
    spot: spot
  };
}
