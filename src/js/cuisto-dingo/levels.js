'use strict';

/* ============================================================
   Cuisto Dingo — configuration partagée (web + CLI)
   - la cuisine (grille) et les postes
   - les ingrédients crus, les recettes (étapes enchaînées)
   - le timing et la montée en difficulté du mode infini
   ============================================================ */

// Grille de la cuisine (10 x 7) :
//   #  mur
//   .  sol (le joueur marche dessus)
//   R  réserve (donne les ingrédients crus)
//   C  planche à découper (cut)
//   F  feu (cook) — il y en a deux
//   P  plan de travail (assemblage des plats)
//   T  poubelle (jeter ce qu'on porte / vider le bol)
//   S  comptoir (servir les clients)
// Chaque case de sol ne touche qu'un seul poste (pas d'ambiguïté) :
// les deux planches sont côte à côte, les deux feux aussi.
const CUISTO_GRID = [
  '##########',
  '#R..CC..P#',
  '#........#',
  '#.....FF.#',
  '#........#',
  '#T..S....#',
  '##########'
];

// Ingrédients crus disponibles à la réserve (émojis pour le rendu).
// L'ordre définit la touche associée : 1..9, 0, a (affiché dans le panneau latéral).
const CUISTO_INGREDIENTS = {
  salade:  { nom: 'Salade',  emoji: '🥬', touche: '1' },
  tomate:  { nom: 'Tomate',  emoji: '🍅', touche: '2' },
  oeuf:    { nom: 'Œuf',     emoji: '🍳', touche: '3' },
  fromage: { nom: 'Fromage', emoji: '🧀', touche: '4' },
  oignon:  { nom: 'Oignon',  emoji: '🧅', touche: '5' },
  pain:    { nom: 'Pain',    emoji: '🍞', touche: '6' },
  steak:   { nom: 'Steak',   emoji: '🥩', touche: '7' },
  poulet:  { nom: 'Poulet',  emoji: '🍗', touche: '8' },
  creme:   { nom: 'Crème',   emoji: '🥛', touche: '9' },
  pate:    { nom: 'Pâtes',   emoji: '🍝', touche: '0' },
  riz:     { nom: 'Riz',     emoji: '🍚', touche: 'a' }
};

// Touche -> id d'ingrédient
const CUISTO_KEYMAP = {};
Object.keys(CUISTO_INGREDIENTS).forEach((id) => { CUISTO_KEYMAP[CUISTO_INGREDIENTS[id].touche] = id; });

// Une part de recette : { type: 'raw' | 'cut' | 'cook', item }
//   raw:X  -> ingrédient cru (réserve)
//   cut:X  -> ingrédient coupé (planche, depuis raw_X)
//   cook:X -> ingrédient cuit (feu, depuis cut_X ou raw_X)
// Les plats sont assemblés au plan de travail quand le bol contient
// toutes les parts d'une recette.
const CUISTO_RECIPES = [
  { id: 'salade',   nom: 'Salade',          emoji: '🥗', prix: 10,
    parts: [ { type: 'cut', item: 'salade' }, { type: 'cut', item: 'tomate' } ] },
  { id: 'omelette', nom: 'Omelette',        emoji: '🍳', prix: 20,
    parts: [ { type: 'cook', item: 'oeuf' }, { type: 'cut', item: 'fromage' } ] },
  { id: 'soupe',    nom: 'Soupe tomate',    emoji: '🍲', prix: 15,
    parts: [ { type: 'cook', item: 'tomate' }, { type: 'raw', item: 'creme' } ] },
  { id: 'burger',   nom: 'Burger',          emoji: '🍔', prix: 25,
    parts: [ { type: 'raw', item: 'pain' }, { type: 'cook', item: 'steak' },
             { type: 'cut', item: 'salade' }, { type: 'cut', item: 'tomate' } ] },
  { id: 'poulet',   nom: 'Poulet rôti',     emoji: '🍗', prix: 30,
    parts: [ { type: 'cook', item: 'poulet' }, { type: 'cut', item: 'oignon' } ] },
  { id: 'pates',    nom: 'Pâtes bolognaise', emoji: '🍝', prix: 30,
    parts: [ { type: 'cook', item: 'pate' }, { type: 'cook', item: 'steak' }, { type: 'cut', item: 'tomate' } ] },
  { id: 'riz',      nom: 'Riz cantonais',   emoji: '🍚', prix: 35,
    parts: [ { type: 'cook', item: 'riz' }, { type: 'cook', item: 'oeuf' },
             { type: 'cut', item: 'oignon' }, { type: 'cut', item: 'salade' } ] }
];

// Timing et règles du mode infini
const CUISTO_TIMING = {
  DT: 0.1,            // pas de temps d'une tick (s)
  MOVE_TIME: 0.25,    // durée d'un déplacement d'une case (s)
  CUT_TIME: 1.5,      // découpe (s)
  COOK_TIME: 2.5,     // cuisson (s)
  BURN_TIME: 20.0,    // après cuisson, délai avant que ça brûle (s) — large
  ASSEMBLE_TIME: 1.5, // assemblage d'un plat (s)
  MAX_CUSTOMERS: 3,   // clients en attente max dans la file
  MAX_LOST: 8,        // clients partis fâchés -> partie terminée
  FIRST_SPAWN: 25,    // délai avant le tout premier client (s) — temps de prendre ses marques
  BASE_SPAWN: 35,     // intervalle d'apparition d'un client au début (s) — très espacé
  MIN_SPAWN: 10,
  BASE_PATIENCE: 120, // patience initiale d'un client (s) — très large
  MIN_PATIENCE: 40,
  RAMP_EVERY: 90,     // montée en difficulté toutes les RAMP_EVERY s (très très douce)
  SCORE_BONUS: 10,    // bonus max pour un service rapide (patience restante)
  TUTORIAL_DISH: 'salade' // première commande (tutoriel, sans limite de temps)
};

// Nom d'un item traité : raw_X / cut_X / cooked_X / burnt_X / dish:<id>
function cuistoItemName(part) {
  if (part.type === 'raw') return 'raw_' + part.item;
  if (part.type === 'cut') return 'cut_' + part.item;
  return 'cooked_' + part.item;
}

// Niveau de difficulté à un temps donné (1 au départ, +1 toutes les RAMP_EVERY s)
function cuistoLevelAt(time) {
  return 1 + Math.floor(time / CUISTO_TIMING.RAMP_EVERY);
}

// Recettes disponibles à un niveau donné
function cuistoRecipesAt(level) {
  const n = Math.min(CUISTO_RECIPES.length, 1 + level); // niveau 1 -> 2 recettes, etc.
  return CUISTO_RECIPES.slice(0, n);
}

// Intervalle d'apparition des clients à un niveau (décroît très lentement)
function cuistoSpawnAt(level) {
  return Math.max(CUISTO_TIMING.MIN_SPAWN, CUISTO_TIMING.BASE_SPAWN - (level - 1) * 1.5);
}

// Patience d'un client à un niveau (décroît très lentement)
function cuistoPatienceAt(level) {
  return Math.max(CUISTO_TIMING.MIN_PATIENCE, CUISTO_TIMING.BASE_PATIENCE - (level - 1) * 1);
}

// Nombre max de plats par commande à un niveau (1 à 3, croissance très lente)
function cuistoOrderSizeAt(level) {
  return Math.min(3, 1 + Math.floor((level - 1) / 4));
}

if (typeof window !== 'undefined') {
  window.CuistoLevels = {
    GRID: CUISTO_GRID,
    INGREDIENTS: CUISTO_INGREDIENTS,
    KEYMAP: CUISTO_KEYMAP,
    RECIPES: CUISTO_RECIPES,
    TIMING: CUISTO_TIMING,
    itemName: cuistoItemName,
    levelAt: cuistoLevelAt,
    recipesAt: cuistoRecipesAt,
    spawnAt: cuistoSpawnAt,
    patienceAt: cuistoPatienceAt,
    orderSizeAt: cuistoOrderSizeAt
  };
}
