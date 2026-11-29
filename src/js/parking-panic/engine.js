'use strict';

/* ============================================================
   Parking Panic — moteur : physique de la voiture, collisions
   (rectangles orientés, séparation d'axes) et détection de la
   place de parking.
   ============================================================ */

const SHOCK_MIN_SPEED = 35;   // vitesse d'impact déclenchant un "choc" (~12 km/h)
const SHOCK_PENALTY = 2;      // secondes ajoutées au chrono par choc
const PARK_HOLD_TIME = 1.0;   // secondes à maintenir dans la place
const PARK_MAX_SPEED = 5;     // vitesse max considérée comme "à l'arrêt"
const PARK_MAX_ANGLE = 0.28;  // ~16° d'écart de cap accepté

// ---------- Voiture ----------
// gear : 1 = marche avant (AV), -1 = marche arrière (AR)
function makeCar(spec, x, y, angle) {
  return { spec, L: spec.L, W: spec.W, x, y, angle, speed: 0, steer: 0, gear: 1 };
}

// ---------- Physique (modèle bicycle, arcade) ----------
// inp : { up, down, left, right, hand } — état des pédales et du volant
function stepCar(car, inp, dt) {
  const s = car.spec;
  // volant (retour progressif vers le centre)
  const steerIn = (inp.left ? -1 : 0) + (inp.right ? 1 : 0);
  const target = steerIn * s.maxSteer;
  const d = target - car.steer;
  const maxD = s.steerSpeed * dt;
  car.steer += Math.max(-maxD, Math.min(maxD, d));
  // le volant mord moins à haute vitesse
  const effSteer = car.steer / (1 + Math.abs(car.speed) * 0.006);
  // pédale d'accélérateur (dans le sens du mode engagé)
  if (inp.up) {
    if (car.gear > 0) car.speed = Math.min(car.speed + s.accel * dt, s.maxF);
    else car.speed = Math.max(car.speed - s.accel * dt, -s.maxR);
  }
  // pédale de frein (ramène vers 0 dans les deux sens)
  if (inp.down) {
    if (car.speed > 0) car.speed = Math.max(0, car.speed - s.brake * dt);
    else car.speed = Math.min(0, car.speed + s.brake * dt);
  }
  // frein à main
  if (inp.hand) car.speed -= car.speed * Math.min(1, 5 * dt);
  // traînée + résistance au roulement
  car.speed -= car.speed * s.drag * dt;
  const roll = 10 * dt;
  if (Math.abs(car.speed) <= roll && !inp.up && !inp.down) car.speed = 0;
  else car.speed -= Math.sign(car.speed) * Math.min(roll, Math.abs(car.speed));
  // cinématique
  const wheelBase = s.L * 0.72;
  car.angle += (car.speed / wheelBase) * Math.tan(effSteer) * dt;
  car.x += Math.cos(car.angle) * car.speed * dt;
  car.y += Math.sin(car.angle) * car.speed * dt;
}

// ---------- Rectangles orientés (OBB) ----------
function obbCorners(o) {
  const co = Math.cos(o.angle), si = Math.sin(o.angle);
  const hl = o.L / 2, hw = o.W / 2;
  const pts = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]];
  return pts.map(([px, py]) => ({ x: o.x + px * co - py * si, y: o.y + px * si + py * co }));
}

// Test de collision OBB vs OBB (séparation d'axes) à partir des coins
// précalculés A et B (tableaux de 4 points). Sans allocation.
function satCollideCoins(A, B) {
  let minDepth = Infinity, nx = 0, ny = 0;
  for (let k = 0; k < 2; k++) {
    const P = k === 0 ? A : B;
    for (let i = 0; i < 2; i++) {
      const p1 = P[i], p2 = P[(i + 1) % 4];
      const ex = p2.x - p1.x, ey = p2.y - p1.y;
      const len = Math.hypot(ex, ey) || 1;
      const ax = -ey / len, ay = ex / len;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (let j = 0; j < 4; j++) {
        const dA = A[j].x * ax + A[j].y * ay;
        if (dA < minA) minA = dA; if (dA > maxA) maxA = dA;
        const dB = B[j].x * ax + B[j].y * ay;
        if (dB < minB) minB = dB; if (dB > maxB) maxB = dB;
      }
      if (maxA <= minB || maxB <= minA) return null; // séparées (ou simples contacts) sur cet axe
      const d1 = maxA - minB; // pousse a dans le sens -ax
      const d2 = maxB - minA; // pousse a dans le sens +ax
      const depth = d1 < d2 ? d1 : d2;
      if (depth < minDepth) {
        minDepth = depth;
        if (d1 < d2) { nx = -ax; ny = -ay; } else { nx = ax; ny = ay; }
      }
    }
  }
  return { nx, ny, depth: minDepth };
}

// Test de collision OBB vs OBB (séparation d'axes).
// Renvoie { nx, ny, depth } : axe minimal de séparation, orienté dans le
// sens où déplacer `a` pour le sortir de `b`, avec la profondeur —
// ou null sans contact.
function satCollide(a, b) {
  return satCollideCoins(obbCorners(a), obbCorners(b));
}

// ---------- Collisions contre murs, blocs et voitures garées ----------
// Les obstacles statiques (murs, blocs, voitures garées) sont fixes pour
// tout le niveau : leurs coins sont précalculés une seule fois (cache sur
// le level) pour alléger la boucle de jeu.
function staticObstacles(level) {
  if (level._staticObs) return level._staticObs;
  const w = level.world.w, h = level.world.h, t = 40;
  const walls = [
    { x: w / 2, y: -t / 2, angle: 0, L: w + 2 * t, W: t },
    { x: w / 2, y: h + t / 2, angle: 0, L: w + 2 * t, W: t },
    { x: -t / 2, y: h / 2, angle: 0, L: t, W: h + 2 * t },
    { x: w + t / 2, y: h / 2, angle: 0, L: t, W: h + 2 * t }
  ];
  const obstacles = walls
    .concat((level.blocks || []).map((b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2, angle: b.angle || 0, L: b.w, W: b.h })))
    .concat(level.parked.map((p) => ({ x: p.x, y: p.y, angle: p.angle, L: p.w, W: p.h })));
  level._staticObs = obstacles.map((o) => ({ coins: obbCorners(o) }));
  return level._staticObs;
}

// Décale la voiture hors de chaque obstacle ; renvoie la vitesse
// d'impact la plus forte (avant amortissement, géré par l'appelant),
// 0 s'il n'y a eu aucun contact.
// level.blocks : rectangles bloquants (trottoirs, bâtiments, murs),
// définis par leur coin haut-gauche { x, y, w, h, kind }.
function collideStatic(car, level) {
  let carCoins = obbCorners(car);
  const obstacles = staticObstacles(level);
  let impact = 0;
  // deux passes pour faire converger la résolution quand plusieurs
  // obstacles se touchent (mur + bordure, etc.) ; la seconde n'a lieu
  // que s'il y a eu au moins un contact à la première
  for (let pass = 0; pass < 2; pass++) {
    let hit = false;
    for (const o of obstacles) {
      const c = satCollideCoins(carCoins, o.coins);
      if (c) {
        // l'axe indique le sens où sortir la voiture de l'obstacle
        car.x += c.nx * c.depth;
        car.y += c.ny * c.depth;
        impact = Math.max(impact, Math.abs(car.speed));
        hit = true;
        carCoins = obbCorners(car); // la voiture a bougé : coins à jour pour la suite
      }
    }
    if (!hit) break;
  }
  return impact;
}

// ---------- Détection de stationnement ----------
function angleNorm(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

// La voiture est bien garée si elle est à l'arrêt, bien droite
// (nez ou cul indifférent) et entièrement dans la place.
function canPark(car, spot) {
  if (Math.abs(car.speed) > PARK_MAX_SPEED) return false;
  const d = Math.abs(angleNorm(car.angle - spot.angle));
  if (d > PARK_MAX_ANGLE && Math.abs(d - Math.PI) > PARK_MAX_ANGLE) return false;
  const co = Math.cos(-spot.angle), si = Math.sin(-spot.angle);
  for (const p of obbCorners(car)) {
    const dx = p.x - spot.x, dy = p.y - spot.y;
    const lx = dx * co - dy * si, ly = dx * si + dy * co;
    if (Math.abs(lx) > spot.w / 2 || Math.abs(ly) > spot.h / 2) return false;
  }
  return true;
}
