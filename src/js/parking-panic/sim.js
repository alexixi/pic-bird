'use strict';

/* ============================================================
   Parking Panic — simulation autonome (sans DOM), partagée entre
   le jeu web (game.js) et l'interface agent (cli/).
   Utilise le moteur pur : engine.js (physique, collisions, place)
   et traffic.js (circulation).
   createSim(level) -> sim :
     sim.player          voiture du joueur (makeCar)
     sim.traffic         voitures en circulation
     sim.inp             { up, down, left, right, hand } à remplir
     sim.step(dt)        avance la simulation, renvoie les événements
                         [{ type: 'impact'|'shock'|'success', ... }]
     sim.toggleGear()    bascule AV/AR si à l'arrêt (comme la touche R)
     sim.time/shocks/parkT/playing/success  état courant
     sim.score()         chrono + pénalités de chocs (arrondi 0.1 s)
     sim.spot            la place cible du niveau
     sim.clone()         copie indépendante (recherche de trajectoire)
   ============================================================ */

function createSim(level) {
  const s = {
    level,
    spot: level.spots[level.target],
    player: makeCar(CAR_SPECS[level.car], level.start.x, level.start.y, level.start.angle),
    traffic: level.traffic.map(makeTraffic),
    pedestrians: (level.pedestrians || []).map(makePedestrian),
    inp: { up: false, down: false, left: false, right: false, hand: false },
    time: 0, shocks: 0, parkT: 0, lastShock: -10,
    playing: true, success: false,
    path: [] // historique des commandes appliquées (utilisé par la CLI)
  };

  s.toggleGear = function () {
    if (!s.playing) return false;
    if (Math.abs(s.player.speed) < 6) { s.player.gear *= -1; return true; }
    return false;
  };

  s.score = function () {
    return Math.round((s.time + s.shocks * SHOCK_PENALTY) * 10) / 10;
  };

  s.step = function (dt) {
    const events = [];
    if (!s.playing) return events;
    s.time += dt;
    stepCar(s.player, s.inp, dt);
    // murs, blocs (trottoirs, bâtiments) et voitures garées
    const impact = collideStatic(s.player, s.level);
    if (impact > 0) {
      if (impact > SHOCK_MIN_SPEED && s.time - s.lastShock > 0.6) {
        s.shocks++; s.lastShock = s.time;
        s.player.speed *= -0.2; // rebond
        events.push({ type: 'shock', impact });
      } else {
        s.player.speed *= 0.4;
        events.push({ type: 'impact', impact });
      }
    }
    // voitures en circulation
    for (const t of s.traffic) {
      updateTraffic(t, dt, s.player);
      if (t.active) {
        const c = satCollide(s.player, t);
        if (c) {
          s.player.x += c.nx * c.depth;
          s.player.y += c.ny * c.depth;
          const ps = Math.abs(s.player.speed);
          s.player.speed *= -0.25;
          t.speed = 0; t.angry = 1.2;
          if (ps > 30 && s.time - s.lastShock > 0.6) {
            s.shocks++; s.lastShock = s.time;
            events.push({ type: 'shock', impact: ps, by: 'traffic' });
          } else {
            events.push({ type: 'impact', impact: ps, by: 'traffic' });
          }
        }
      }
    }
    // piétons : ils traversent, et un contact avec la voiture = choc
    for (const p of s.pedestrians) {
      updatePedestrian(p, dt, s.player);
      if (p.active) {
        const c = satCollide(s.player, p);
        if (c) {
          s.player.x += c.nx * c.depth;
          s.player.y += c.ny * c.depth;
          const ps = Math.abs(s.player.speed);
          s.player.speed *= -0.3;
          p.scared = 1.5; // le piéton sursaute et détale
          if (ps > SHOCK_MIN_SPEED * 0.5 && s.time - s.lastShock > 0.6) {
            s.shocks++; s.lastShock = s.time;
            events.push({ type: 'shock', impact: ps, by: 'pedestrian' });
          } else {
            events.push({ type: 'impact', impact: ps, by: 'pedestrian' });
          }
        }
      }
    }
    // stationnement dans la place cible
    if (canPark(s.player, s.spot)) {
      s.parkT += dt;
      if (s.parkT >= PARK_HOLD_TIME) {
        s.playing = false;
        s.success = true;
        events.push({ type: 'success' });
      }
    } else {
      s.parkT = 0;
    }
    return events;
  };

  // Copie indépendante de la simulation (pour la recherche de trajectoire).
  s.clone = function () {
    const c = createSim(s.level);
    c.player = Object.assign({}, s.player);
    c.traffic = s.traffic.map((t) => Object.assign({}, t));
    c.pedestrians = s.pedestrians.map((p) => Object.assign({}, p));
    c.inp = Object.assign({}, s.inp);
    c.time = s.time; c.shocks = s.shocks; c.parkT = s.parkT;
    c.lastShock = s.lastShock; c.playing = s.playing; c.success = s.success;
    c.path = s.path.slice();
    return c;
  };

  return s;
}

if (typeof window !== 'undefined') {
  window.ParkingSim = { createSim };
}
