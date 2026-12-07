'use strict';

/* ============================================================
   Parking Panic — rendu du monde (canvas 2D)
   Caméra rapprochée qui suit le joueur ; sol, routes, blocs
   bloquants (bâtiments, trottoirs, bordures, murs), décor (arbres,
   lampadaires, passages piétons), places de parking et voitures.
   ============================================================ */

const VIEW_W = 720, VIEW_H = 450; // zone du monde visible (unités)

function rr(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// Voiture centrée en (x, y), cap `angle`, carrosserie L×W.
// opts : { color, braking, reverse, angry }
function drawCar(c, x, y, angle, L, W, opts) {
  const o = opts || {};
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  // ombre
  c.fillStyle = 'rgba(0,0,0,0.25)';
  rr(c, -L / 2 + 2, -W / 2 + 3, L, W, W / 2.2); c.fill();
  // carrosserie
  c.fillStyle = o.color || '#cccccc';
  rr(c, -L / 2, -W / 2, L, W, W / 2.4); c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 1.5; c.stroke();
  // vitres : pare-brise à l'avant (+x), lunette à l'arrière
  c.fillStyle = 'rgba(190,220,235,0.9)';
  rr(c, -L * 0.06, -W / 2 + 2.5, L * 0.2, W - 5, 3); c.fill();
  rr(c, -L * 0.44, -W / 2 + 2.5, L * 0.18, W - 5, 3); c.fill();
  // toit
  c.fillStyle = 'rgba(0,0,0,0.18)';
  rr(c, -L * 0.27, -W / 2 + 3, L * 0.15, W - 6, 3); c.fill();
  // roues
  c.fillStyle = '#17181c';
  const wy = W / 2 - 1.5;
  for (const [wx, sy] of [[-L * 0.32, -1], [L * 0.32, -1], [-L * 0.32, 1], [L * 0.32, 1]]) {
    rr(c, wx - 4.5, sy * wy - 2.6, 9, 5.2, 2); c.fill();
  }
  // phares (avant)
  c.fillStyle = '#f5f0c8';
  c.beginPath(); c.arc(L / 2 - 1.5, -W / 4, 2.2, 0, Math.PI * 2); c.fill();
  c.beginPath(); c.arc(L / 2 - 1.5, W / 4, 2.2, 0, Math.PI * 2); c.fill();
  // feux arrière (rougris, vifs au freinage)
  c.fillStyle = o.braking ? '#ff2a2a' : 'rgba(200,60,50,0.8)';
  c.beginPath(); c.arc(-L / 2 + 1.5, -W / 4, 2.2, 0, Math.PI * 2); c.fill();
  c.beginPath(); c.arc(-L / 2 + 1.5, W / 4, 2.2, 0, Math.PI * 2); c.fill();
  // feu de recul (marche arrière engagée)
  if (o.reverse) {
    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(-L / 2 + 1.5, 0, 2.6, 0, Math.PI * 2); c.fill();
  }
  c.restore();
  // klaxon énervé au-dessus de la voiture
  if (o.angry > 0) {
    c.fillStyle = '#ffd23a';
    c.font = 'bold 16px sans-serif';
    c.textAlign = 'center';
    c.fillText('!', x, y - W / 2 - 8);
  }
}

// Piéton : petit bonhomme (corps + tête), ~70 cm.
function drawPedestrian(c, p) {
  c.save();
  c.translate(p.x, p.y);
  c.rotate(p.angle);
  // ombre
  c.fillStyle = 'rgba(0,0,0,0.3)';
  c.beginPath(); c.arc(1.5, 2, 5, 0, Math.PI * 2); c.fill();
  // corps (manteau)
  c.fillStyle = p.def.color || '#d9a13a';
  c.beginPath(); c.arc(0, 0, 4.6, 0, Math.PI * 2); c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.4)'; c.lineWidth = 1; c.stroke();
  // tête
  c.fillStyle = '#e8c39a';
  c.beginPath(); c.arc(1.5, 0, 2.4, 0, Math.PI * 2); c.fill();
  // si percuté : petit nuage de poussière / point d'exclamation
  if (p.scared > 0) {
    c.rotate(-p.angle);
    c.fillStyle = '#ffd23a';
    c.font = 'bold 13px sans-serif';
    c.textAlign = 'center';
    c.fillText('!', 0, -9);
  }
  c.restore();
}

// ---------- Blocs bloquants ----------
// b : { x, y, w, h, kind } — x,y = coin haut-gauche
function drawBlock(c, b) {
  const x = b.x, y = b.y, w = b.w, h = b.h;
  if (b.kind === 'building') {
    c.fillStyle = '#454a58'; c.fillRect(x, y, w, h);
    c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 3; c.strokeRect(x, y, w, h);
    // fenêtres, certaines allumées (déteterministe)
    const cols = Math.floor(w / 70), rows = Math.max(1, Math.floor(h / 60));
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        c.fillStyle = (i * 7 + j * 13) % 4 === 0 ? '#e8d47a' : '#2e3340';
        c.fillRect(x + 18 + i * 70, y + 14 + j * 60, 34, 30);
      }
    }
  } else if (b.kind === 'sidewalk') {
    c.fillStyle = '#83868f'; c.fillRect(x, y, w, h);
    c.strokeStyle = 'rgba(0,0,0,0.22)'; c.lineWidth = 1.5;
    for (let gx = x + 40; gx < x + w; gx += 40) { c.beginPath(); c.moveTo(gx, y); c.lineTo(gx, y + h); c.stroke(); }
    for (let gy = y + 40; gy < y + h; gy += 40) { c.beginPath(); c.moveTo(x, gy); c.lineTo(x + w, gy); c.stroke(); }
    c.strokeStyle = '#5f6168'; c.lineWidth = 4; c.strokeRect(x + 2, y + 2, w - 4, h - 4);
  } else if (b.kind === 'curb') {
    c.fillStyle = '#7d808a'; c.fillRect(x, y, w, h);
    c.strokeStyle = '#d9b23a'; c.lineWidth = 3; c.strokeRect(x + 3, y + 3, w - 6, h - 6);
  } else if (b.kind === 'wall') {
    c.fillStyle = '#33363f'; c.fillRect(x, y, w, h);
    c.fillStyle = '#4a4e5a'; c.fillRect(x, y, w, 8);
    c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 2; c.strokeRect(x, y, w, h);
  } else if (b.kind === 'island') {
    // îlot central : herbe + bordure jaune + arbre
    c.fillStyle = '#5d7a4c'; c.fillRect(x, y, w, h);
    c.strokeStyle = '#d9b23a'; c.lineWidth = 3; c.strokeRect(x + 3, y + 3, w - 6, h - 6);
    c.fillStyle = '#4a3826'; c.fillRect(x + w / 2 - 2.5, y + h / 2 - 2, 5, 10);
    c.fillStyle = '#3f6b35'; c.beginPath(); c.arc(x + w / 2, y + h / 2 - 8, 11, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#4d8242'; c.beginPath(); c.arc(x + w / 2 - 4, y + h / 2 - 12, 6.5, 0, Math.PI * 2); c.fill();
  } else if (b.kind === 'pillar') {
    // pilier béton (parking souterrain) : carré avec ombre portée
    c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x + 4, y + 5, w, h);
    c.fillStyle = '#565a66'; c.fillRect(x, y, w, h);
    c.strokeStyle = '#2e3038'; c.lineWidth = 2.5; c.strokeRect(x + 1, y + 1, w - 2, h - 2);
    c.fillStyle = '#6a6f7d'; c.fillRect(x + 4, y + 4, w - 8, 6);
    // bande réfléchissante jaune en pied de pilier
    c.fillStyle = '#d9b23a'; c.fillRect(x, y + h - 5, w, 5);
  } else { // grass / défaut
    c.fillStyle = '#5d7a4c'; c.fillRect(x, y, w, h);
  }
}

// ---------- Décor ----------
// d : { type: 'tree'|'lamp'|'zebra', x, y, w, h, r }
function drawDecor(c, d) {
  if (d.type === 'tree') {
    c.fillStyle = '#4a3826'; c.fillRect(d.x - 2.5, d.y - 2, 5, 10);
    c.fillStyle = '#3f6b35'; c.beginPath(); c.arc(d.x, d.y - 8, d.r || 11, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#4d8242'; c.beginPath(); c.arc(d.x - 4, d.y - 12, (d.r || 11) * 0.6, 0, Math.PI * 2); c.fill();
  } else if (d.type === 'lamp') {
    c.strokeStyle = '#2c2e36'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(d.x, d.y + 10); c.lineTo(d.x, d.y - 12); c.stroke();
    c.fillStyle = '#f0e6b0'; c.beginPath(); c.arc(d.x, d.y - 14, 4, 0, Math.PI * 2); c.fill();
  } else if (d.type === 'zebra') {
    c.fillStyle = 'rgba(255,255,255,0.75)';
    for (let sx = d.x + 6; sx < d.x + d.w - 6; sx += 16) c.fillRect(sx, d.y + 8, 8, d.h - 16);
  } else if (d.type === 'bush') {
    c.fillStyle = '#3f6b35'; c.beginPath(); c.arc(d.x, d.y, 7, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#4d8242'; c.beginPath(); c.arc(d.x + 5, d.y - 3, 5, 0, Math.PI * 2); c.fill();
  } else if (d.type === 'arrow') {
    // flèche de sens peinte sur la chaussée
    c.save(); c.translate(d.x, d.y); c.rotate(d.angle || 0);
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.fillRect(-12, -2.5, 18, 5);
    c.beginPath(); c.moveTo(14, 0); c.lineTo(2, -7); c.lineTo(2, 7); c.closePath(); c.fill();
    c.restore();
  }
}

function drawGame(c, CW, CH, S) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#20222a';
  c.fillRect(0, 0, CW, CH);
  if (!S.level) return;
  const level = S.level;

  // caméra : suit le joueur, bornée au monde
  const s = Math.min(CW / VIEW_W, CH / VIEW_H);
  const visW = CW / s, visH = CH / s;
  const clampCam = (v, vis, world) => (vis >= world ? world / 2 : Math.max(vis / 2, Math.min(world - vis / 2, v)));
  const camX = clampCam(S.player ? S.player.x : level.world.w / 2, visW, level.world.w);
  const camY = clampCam(S.player ? S.player.y : level.world.h / 2, visH, level.world.h);
  c.setTransform(s, 0, 0, s, CW / 2 - camX * s, CH / 2 - camY * s);

  const w = level.world;
  // sol (asphalte de parking ou pelouse de rue)
  c.fillStyle = level.ground || '#4b4e58';
  c.fillRect(0, 0, w.w, w.h);
  c.strokeStyle = '#2c2e36'; c.lineWidth = 6;
  c.strokeRect(0, 0, w.w, w.h);
  // routes : asphalte foncé, ligne médiane jaune, bandes de rive
  for (const r of level.roads) {
    c.fillStyle = '#3a3d46';
    c.fillRect(r.x, r.y, r.w, r.h);
    c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 2;
    c.strokeRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
    c.strokeStyle = '#d9b23a'; c.lineWidth = 2.5; c.setLineDash([18, 16]);
    c.beginPath();
    if (r.w >= r.h) { const y = r.y + r.h / 2; c.moveTo(r.x + 8, y); c.lineTo(r.x + r.w - 8, y); }
    else { const x = r.x + r.w / 2; c.moveTo(x, r.y + 8); c.lineTo(x, r.y + r.h - 8); }
    c.stroke();
    c.setLineDash([]);
  }
  // passages piétons (sur la chaussée)
  for (const d of level.decor || []) if (d.type === 'zebra') drawDecor(c, d);
  // blocs bloquants (bâtiments, trottoirs, bordures, murs)
  for (const b of level.blocks || []) drawBlock(c, b);
  // autre décor (arbres, lampadaires)
  for (const d of level.decor || []) if (d.type !== 'zebra') drawDecor(c, d);
  // places de parking (la cible pulse en vert)
  level.spots.forEach((sp, i) => {
    const target = i === level.target;
    c.save();
    c.translate(sp.x, sp.y);
    c.rotate(sp.angle);
    if (target) {
      const pulse = 0.25 + 0.15 * Math.sin(performance.now() / 250);
      c.fillStyle = 'rgba(76,224,122,' + pulse.toFixed(3) + ')';
      c.fillRect(-sp.w / 2, -sp.h / 2, sp.w, sp.h);
      c.strokeStyle = '#4ce07a'; c.lineWidth = 3.5;
    } else {
      c.strokeStyle = 'rgba(255,255,255,0.75)'; c.lineWidth = 2.5;
    }
    c.strokeRect(-sp.w / 2, -sp.h / 2, sp.w, sp.h);
    c.restore();
  });
  // voitures garées (dont mal garées)
  for (const p of level.parked) {
    drawCar(c, p.x, p.y, p.angle, p.w, p.h, { color: p.color });
  }
  // circulation
  for (const t of S.traffic) {
    if (t.active) {
      drawCar(c, t.x, t.y, t.angle, t.spec.L, t.spec.W, { color: t.def.color, braking: t.braking, angry: t.angry });
    }
  }
  // piétons
  for (const p of S.pedestrians || []) {
    if (p.active) drawPedestrian(c, p);
  }
  // voiture du joueur
  if (S.player) {
    const p = S.player;
    drawCar(c, p.x, p.y, p.angle, p.spec.L, p.spec.W, {
      color: p.spec.color,
      braking: !!(S.inp && S.inp.down),
      reverse: p.gear < 0
    });
  }
  // flash rouge après un choc
  if (S.flash > 0) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = 'rgba(214,69,69,' + Math.min(0.35, S.flash).toFixed(3) + ')';
    c.fillRect(0, 0, CW, CH);
  }
}
