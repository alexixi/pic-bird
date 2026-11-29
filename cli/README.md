# Pic'Bird — interface agent (CLI + MCP)

Les vrais moteurs des jeux web (chargés depuis `src/js/` dans un contexte `vm`
Node, sans navigateur) sont exposés à un agent par deux interfaces :

- **CLI** : `node cli/picbird.js <commande>` — zéro dépendance, Node >= 18
- **Serveur MCP** : `node cli/mcp.js` — protocole MCP sur stdio (JSON-RPC 2.0,
  messages délimités par des newlines), 16 outils `picbird_*`

La sauvegarde (progression du parcours) est un fichier JSON, équivalent du
`localStorage` du navigateur : `./picbird-save.json` par défaut, surchargeable
par `--save <fichier>` ou la variable d'environnement `PICBIRD_SAVE`.

## Voir un agent jouer tout seul (démo)

```bash
node cli/agent-demo.js --fresh
```

Termine le parcours complet sans intervention : Catch Bird (photo à 120 pts),
Plan de Table (`solve` + `validate` des 3 niveaux), Parking Panic (`auto` sur
les places en bataille/épi, pilotage itératif `drive` + état chaîné sur un
créneau) → les 3 jeux « REUSSI » dans `status`.

## CLI

```
node cli/picbird.js status                     # état du parcours (débloqué/réussi)
node cli/picbird.js save show|reset            # voir / réinitialiser la sauvegarde
node cli/picbird.js save export|import <fichier>

node cli/picbird.js plan levels                # niveaux du Plan de Table
node cli/picbird.js plan show <n>              # invités + relations nommées
node cli/picbird.js plan score <n> --placement "0:0:0,1:0:1,..."
node cli/picbird.js plan solve <n> [--seed N]  # placement optimal calculé
node cli/picbird.js plan validate <n> --placement "..."   # enregistre si réussi

node cli/picbird.js parking levels             # niveaux de Parking Panic
node cli/picbird.js parking state <n>          # départ, place cible, obstacles
node cli/picbird.js parking drive <n> --script "1.0:up; 0.5:up+left; 0.8:"
                    [--seed N] [--state-in F] [--state-out F]
node cli/picbird.js parking solve <n> [--seed N] [--beam B] [--max-time T]
node cli/picbird.js parking auto <n>           # pilote automatique (pure pursuit)

node cli/picbird.js catchbird status
node cli/picbird.js catchbird photo <score>    # enregistrer une photo (pts)
```

Toutes les commandes acceptent `--json` (sortie machine).

### Formats

- **Placement** (Plan de Table) : `"0:0:0,1:0:1,..."` = invité:table:siège,
  ou JSON (`{"0":{"table":0,"seat":0},...}` ou `[{"guest":0,"table":0,"seat":0},...]`).
- **Script de conduite** (Parking Panic) : segments `"durée:cmd+cmd+..."`
  séparés par `;` (ou `|` / retour à la ligne). Commandes : `up` (accélérer),
  `down` (freiner), `left` / `right` (volant), `hand` (frein à main),
  `gear` (bascule marche avant/arrière, à l'arrêt). Ex :
  `"2.0:up; 0.6:up+left; 0.8:; 0.5:down; 0.2:gear; 1.5:up"`.
  La simulation est cadencée à dt = 1/60 s, déterministe avec `--seed`.

### Pilotage itératif (créneaux)

`parking drive` rejoue un script depuis le départ, mais peut reprendre un état
de simulation : `--state-in F` lit l'état, `--state-out F` l'écrit (le JSON de
retour contient aussi `simState`). Un agent peut donc jouer segment par segment :
lire l'état (position, cap, vitesse), décider, enchaîner.

```bash
node cli/picbird.js parking drive 2 --script "0.4:up" --state-out /tmp/s1.json --json
node cli/picbird.js parking drive 2 --script "0.4:up" --state-in /tmp/s1.json --state-out /tmp/s2.json --json
# ...
```

### `parking auto` vs `solve` vs pilotage manuel

- `auto` (pure pursuit sur waypoints) réussit bien les places en bataille et
  en épi (niveaux 0, 1, 3, 4).
- `solve` (beam search sur un vocabulaire de commandes) propose un script
  gagnant quand il y arrive — utile comme point de départ.
- Les créneaux serrés (niveaux 2, 5, 6, 7) se jouent en pilotage itératif
  (`drive` + `--state-in/--state-out`), comme un humain au clavier.

## MCP

```bash
node cli/mcp.js
```

Protocole MCP standard sur stdio (`initialize`, `tools/list`, `tools/call`...).
Outils exposés (tous prennent un argument optionnel `save`) :

| Outil | Rôle |
|---|---|
| `picbird_status` | état du parcours |
| `picbird_save_show / _reset / _export / _import` | sauvegarde fichier |
| `picbird_plan_levels / _show / _score / _solve / _validate` | Plan de Table |
| `picbird_parking_levels / _state / _drive / _solve` | Parking Panic |
| `picbird_catchbird_status / _photo` | Catch Bird |

## Comment ça marche

```
cli/
├── picbird.js            CLI (parse args, rendu texte/--json)
├── mcp.js                serveur MCP stdio (JSON-RPC pur, sans SDK)
├── agent-demo.js         agent de démo : termine le parcours tout seul
├── core.js               charge les moteurs des jeux dans un vm + outils métier
└── solve-in-context.js   recherche de trajectoire exécutée DANS le vm du jeu
```

`core.js` charge les fichiers `<script>` originaux (`src/js/plan-de-table/{levels,scoring}.js`,
`src/js/parking-panic/{levels,engine,traffic,sim}.js`, `src/js/progression.js`)
dans un contexte `vm` Node : `localStorage` y est émulé par la sauvegarde fichier
et `Math.random` est seedable (simulations déterministes). La logique des jeux
n'est donc **pas dupliquée** : web et agent partagent le même code.

- Plan de Table : le scoring pur vit dans `src/js/plan-de-table/scoring.js`
  (partagé web/CLI) ; `game.js` l'utilise via des wrappers.
- Parking Panic : la boucle de jeu complète vit dans `src/js/parking-panic/sim.js`
  (`createSim(level)` : `step(dt)`, `toggleGear()`, `clone()`...) ; `game.js`
  (web) et la CLI l'utilisent tels quels.

## Échanger la sauvegarde avec le navigateur

Dans la console web de Pic'Bird :

```js
copy(JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('picbird.')).map(k=>[k,localStorage.getItem(k)]))))
```

puis `node cli/picbird.js save import <fichier>` (et inversement avec `save export`).
