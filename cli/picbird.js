#!/usr/bin/env node
'use strict';

/* ============================================================
   Pic'Bird — CLI agent (zéro dépendance, Node >= 18).

   Pilote les vrais moteurs des jeux web (chargés depuis src/js)
   sans navigateur : progression du parcours, Plan de Table
   (score / solution / validation) et Parking Panic (simulation
   de conduite déterministe, recherche de trajectoire).

   Usage : node cli/picbird.js <commande> [options]
   Toutes les commandes acceptent --json (sortie machine) et
   --save <fichier> (sauvegarde ; défaut ./picbird-save.json ou
   $PICBIRD_SAVE).
   ============================================================ */

const core = require('./core');

const USAGE = `
Pic'Bird — piloter les jeux depuis un agent (CLI)

  status                                  état du parcours (jeux débloqués/réussis)
  save show | reset                       voir / réinitialiser la sauvegarde
  save export <fichier> | import <fichier> transférer la sauvegarde

  plan levels                             liste des niveaux du Plan de Table
  plan show <n>                           invités et relations d'un niveau
  plan score <n> --placement P            ambiance d'un placement
  plan solve <n> [--seed N]               calcule un placement optimal
  plan validate <n> --placement P         valide et enregistre si réussi
      P = "0:0:0,1:0:1,..." (invité:table:siège) ou JSON

  parking levels                          liste des niveaux de Parking Panic
  parking state <n>                       état initial d'un niveau
  parking drive <n> --script S [--seed N] [--state-in F] [--state-out F]
                                          simule un script de conduite (avec chaînage
                                          d'état possible pour un pilotage itératif)
  parking solve <n> [--seed N] [--beam B] [--max-time T]  cherche un script (beam search)
  parking auto <n> [--max-time T]         pilote automatique (pure pursuit)
      S = "1.0:up; 0.5:up+left; 0.8:; 0.4:down; 0.2:gear; 1.2:up"
      (durée en s : up=accélérer, down=freiner, left/right=volant,
       hand=frein à main, gear=bascule AV/AR à l'arrêt)

  catchbird status                        record et photos de Catch Bird
  catchbird photo <score>                 enregistre une photo (pts)

  cuisto info                             cuisine, recettes, timing, commandes
  cuisto play --script S [--seed N] [--state-in F] [--state-out F]
                                          joue un script d'actions, état JSON
                                          (chaînable avec --state-in/--state-out)
  cuisto auto [--seed N] [--max-time T]   pilote automatique (bot) jusqu'au game over
  cuisto score <score>                    enregistre un score de partie terminée
  cuisto status                           record et parties de Cuisto Dingo
      S = "move:right; take:tomate; wait:20; interact; move:up; ..."
      (move:up|down|left|right, take:<ingrédient>, interact, wait:<n ticks>)

Options : --json (sortie JSON), --save <fichier> (sauvegarde utilisée)
Ex      : node cli/picbird.js plan solve 0 --json
          node cli/picbird.js parking drive 0 --script "2:up; 0.5:up+left"
          node cli/picbird.js cuisto auto --seed 1
`;

function parseArgs(argv) {
  const args = { _: [], opts: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.opts.json = true;
    else if (a === '--save') args.opts.save = argv[++i];
    else if (a === '--placement') args.opts.placement = argv[++i];
    else if (a === '--script') args.opts.script = argv[++i];
    else if (a === '--seed') args.opts.seed = Number(argv[++i]);
    else if (a === '--beam') args.opts.beam = Number(argv[++i]);
    else if (a === '--max-time') args.opts.maxTime = Number(argv[++i]);
    else if (a === '--state-in') args.opts.stateIn = argv[++i];
    else if (a === '--state-out') args.opts.stateOut = argv[++i];
    else if (a === '--help' || a === '-h') args.opts.help = true;
    else args._.push(a);
  }
  return args;
}

function print(obj, opts) {
  if (opts.json) { console.log(JSON.stringify(obj, null, 2)); return; }
  render(obj);
}

function render(o) {
  // rendu texte simple et lisible en français
  if (o.jeux) {
    console.log('Parcours Pic\'Bird (sauvegarde : ' + o.savePath + ')');
    o.jeux.forEach((j, i) => {
      const etat = j.cleared ? 'REUSSI' : j.unlocked ? 'débloqué' : 'verrouillé';
      console.log('  ' + (i + 1) + '. ' + j.title + ' — ' + etat + ' — ' + j.detail);
    });
    return;
  }
  if (o.saves) {
    console.log('Sauvegarde : ' + o.savePath);
    for (const k of Object.keys(o.saves)) console.log('  ' + k + ' : ' + JSON.stringify(o.saves[k]));
    return;
  }
  if (o.niveaux) {
    const titre = o.needDone ? 'Parking Panic' : 'Plan de Table';
    console.log(titre + ' — ' + o.niveaux.length + ' niveau(x)' + (o.needDone ? ' (objectif : ' + o.needDone + ' réussis)' : ''));
    o.niveaux.forEach((n) => {
      if (n.guests) console.log('  ' + n.index + '. ' + n.name + ' — ' + n.guests.length + ' invités, ' + n.tables + ' tables de ' + n.seats + ', objectif ' + n.seuil + ' %');
      else console.log('  ' + n.index + '. ' + n.name + ' — ' + n.carNom + ', ' + n.voituresGarees + ' voitures garées, trafic ' + n.trafic + ', piétons ' + (n.pietons || 0));
    });
    return;
  }
  if (o.relations) {
    console.log('Niveau ' + o.index + ' — ' + o.name + ' (objectif ' + o.seuil + ' %, ' + o.tables + ' tables de ' + o.seats + ')');
    console.log('  invités : ' + o.guests.join(', '));
    console.log('  relations :');
    for (const r of o.relations) console.log('    ' + r.a + ' ↔ ' + r.b + ' : ' + (r.v > 0 ? '+' : '') + r.v);
    return;
  }
  if (o.ambiance != null && o.index != null && o.placement != null) {
    console.log('Niveau ' + o.index + ' (' + o.name + ') — ambiance ' + o.ambiance + ' % / objectif ' + o.seuil + ' % => ' + (o.reussi ? 'RÉUSSI' : 'insuffisant'));
    if (o.conflicts && o.conflicts.length) console.log('  conflits : ' + o.conflicts.map((c) => c.a + '×' + c.b + ' (' + c.v + ')').join(', '));
    console.log('  placement : ' + o.placement);
    return;
  }
  if (o.over != null && o.stations && o.customers) {
    console.log('Cuisto Dingo — ' + (o.over ? 'PARTIE TERMINÉE' : 'en cours') +
      ' — score ' + o.score + ', servis ' + o.served + ', perdus ' + o.lost + '/' + o.maxLost +
      ', niveau ' + o.level + ', t=' + o.time + ' s');
    console.log('  joueur : x=' + o.player.x + ' y=' + o.player.y + (o.player.carrying ? ' porte ' + o.player.carrying : ' (mains vides)'));
    for (const s of o.stations) {
      if (s.state !== 'idle' || (s.bowl && s.bowl.length))
        console.log('  poste ' + s.id + ' (' + s.type + ') : ' + s.state + (s.item ? ' ' + s.item : '') + (s.bowl && s.bowl.length ? ' bol=[' + s.bowl.join(',') + ']' : '') + (s.progress ? ' ' + Math.round(s.progress * 100) + '%' : ''));
    }
    for (const c of o.customers)
      console.log('  client ' + c.id + ' : ' + c.orderDetail.join(', ') + ' — patience ' + c.patience + '/' + c.maxPatience + ' s');
    if (o.record) console.log('  record : ' + o.record.best + ' pts (' + o.record.runs + ' parties) => ' + (o.record.reussi ? 'RÉUSSI' : 'objectif ' + o.record.seuil + ' pts'));
    return;
  }
  if (o.script && o.index != null && o.solved != null) {
    console.log('Niveau ' + o.index + ' (' + o.name + ') — ' + (o.success ? 'GARÉ en ' + o.score + ' s, ' + o.shocks + ' choc(s)' : 'pas de solution trouvée'));
    console.log('  script : ' + o.script);
    return;
  }
  if (o.script && o.events) {
    console.log('Niveau ' + o.index + ' (' + o.name + ') — ' + (o.success ? 'GARÉ ! score ' + o.score + ' s' : 'pas garé') +
      ' — t=' + o.time + ' s, chocs=' + o.shocks + ', parkT=' + o.parkT);
    console.log('  voiture : x=' + o.player.x + ' y=' + o.player.y + ' cap=' + o.player.angle + ' vit=' + o.player.speed + ' mode=' + (o.player.gear > 0 ? 'AV' : 'AR'));
    console.log('  script : ' + o.script);
    return;
  }
  if (o.monde) {
    console.log('Niveau ' + o.index + ' — ' + o.name + ' (' + o.carNom + ')');
    console.log('  départ : x=' + o.start.x + ' y=' + o.start.y + ' cap=' + o.start.angle);
    console.log('  place cible : x=' + o.spot.x + ' y=' + o.spot.y + ' w=' + o.spot.w + ' h=' + o.spot.h + ' cap=' + o.spot.angle);
    console.log('  voitures garées : ' + o.parked.length + ', trafic : ' + o.traffic.length + ', piétons : ' + (o.pedestrians ? o.pedestrians.length : 0));
    console.log('  commandes : ' + o.commandes.join(', '));
    return;
  }
  if (o.best != null && o.photos != null) {
    console.log('Catch Bird — record ' + o.best + ' pts (' + o.photos + ' photo(s)), objectif ' + o.seuil + ' pts => ' + (o.reussi ? 'RÉUSSI' : 'à faire'));
    return;
  }
  if (o.best != null && o.runs != null && o.seuil != null && o.photos == null) {
    console.log('Cuisto Dingo — record ' + o.best + ' pts (' + o.runs + ' partie(s)), objectif ' + o.seuil + ' pts => ' + (o.reussi ? 'RÉUSSI' : 'à faire'));
    return;
  }
  if (o.grille && o.recettes) {
    console.log('Cuisto Dingo — la cuisine (' + o.grille[0].length + 'x' + o.grille.length + ')');
    o.grille.forEach((l) => console.log('  ' + l));
    console.log('  postes : ' + Object.entries(o.legende).map(([k, v]) => k + '=' + v).join(', '));
    console.log('  recettes :');
    for (const r of o.recettes) console.log('    ' + r.emoji + ' ' + r.nom + ' (' + r.prix + ' pts) : ' + r.parts.join(' + '));
    console.log('  commandes : ' + o.commandes.join(' ; '));
    return;
  }
  console.log(JSON.stringify(o, null, 2));
}

function main() {
  const { _, opts } = parseArgs(process.argv.slice(2));
  const cmd = _[0];
  const sub = _[1];
  const arg = _[2];
  const A = core.api;

  try {
    if (opts.help || !cmd || cmd === 'help') { console.log(USAGE); return; }

    if (cmd === 'status') return print(A.status(opts), opts);

    if (cmd === 'save') {
      if (sub === 'show') return print(A.saveShow(opts), opts);
      if (sub === 'reset') return print(A.saveReset(opts), opts);
      if (sub === 'export' && arg) return print(A.saveExport(opts, arg), opts);
      if (sub === 'import' && arg) return print(A.saveImport(opts, arg), opts);
      throw new Error('usage: save show|reset|export <fichier>|import <fichier>');
    }

    if (cmd === 'plan') {
      if (sub === 'levels') return print(A.planLevels(opts), opts);
      if (sub === 'show') return print(A.planShow(opts, Number(arg)), opts);
      if (sub === 'score') return print(A.planScore(opts, Number(arg), opts.placement), opts);
      if (sub === 'solve') return print(A.planSolve(opts, Number(arg), opts.seed), opts);
      if (sub === 'validate') return print(A.planValidate(opts, Number(arg), opts.placement), opts);
      throw new Error('usage: plan levels|show <n>|score <n> --placement P|solve <n>|validate <n> --placement P');
    }

    if (cmd === 'parking') {
      if (sub === 'levels') return print(A.parkingLevels(opts), opts);
      if (sub === 'state') return print(A.parkingState(opts, Number(arg)), opts);
      if (sub === 'drive') {
        if (!opts.script) throw new Error('--script requis, ex: "1.0:up; 0.5:up+left; 0.8:"');
        return print(A.parkingDrive(opts, Number(arg), opts.script, opts.seed), opts);
      }
      // --state-in/--state-out : repris dans opts pour le pilotage itératif
      if (sub === 'solve') return print(A.parkingSolve(opts, Number(arg), opts.seed, opts.beam, opts.maxTime), opts);
      if (sub === 'auto') return print(A.parkingAuto(opts, Number(arg), opts.seed, opts.maxTime), opts);
      throw new Error('usage: parking levels|state <n>|drive <n> --script S|solve <n>|auto <n>');
    }

    if (cmd === 'catchbird') {
      if (sub === 'status') return print(A.catchbirdStatus(opts), opts);
      if (sub === 'photo') return print(A.catchbirdPhoto(opts, Number(arg)), opts);
      throw new Error('usage: catchbird status|photo <score>');
    }

    if (cmd === 'cuisto') {
      if (sub === 'info') return print(A.cuistoInfo(opts), opts);
      if (sub === 'status') return print(A.cuistoStatus(opts), opts);
      if (sub === 'score') return print(A.cuistoRecordScore(opts, Number(arg)), opts);
      if (sub === 'play') {
        if (!opts.script) throw new Error('--script requis, ex: "move:right; take:tomate; wait:20; interact"');
        return print(A.cuistoPlay(opts, opts.script, opts.seed), opts);
      }
      if (sub === 'auto') return print(A.cuistoAuto(opts, opts.seed, opts.maxTime), opts);
      throw new Error('usage: cuisto info|status|score <n>|play --script S|auto [--seed N]');
    }

    console.log(USAGE);
    process.exitCode = 1;
  } catch (e) {
    console.error('Erreur : ' + e.message);
    if (!opts.json) console.error('(voir --help pour l\'usage)');
    process.exitCode = 1;
  }
}

main();
