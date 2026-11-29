# AGENT.md — comment un agent joue à Pic'Bird

Pic'Bird est une plateforme web de mini-jeux (`src/` : hub + Catch Bird,
Plan de Table, Parking Panic). **Un agent peut y jouer sans navigateur** :
les vrais moteurs des jeux sont exposés par une CLI et un serveur MCP.

Pour jouer dans un navigateur (version web) :
```bash
cd src && python3 -m http.server 8000   # puis http://localhost:8000
```

## TL;DR — voir un agent terminer le parcours tout seul

```bash
node cli/agent-demo.js --fresh
```

L'agent enchaîne : photo Catch Bird (record 120 pts) → `plan solve` +
`plan validate` des 3 niveaux → Parking Panic (`auto` sur les places en
bataille/épi, pilotage itératif sur un créneau) → les 3 jeux « REUSSI ».

## Les 3 façons de piloter les jeux

| Façon | Commande | Quand l'utiliser |
|---|---|---|
| Démo auto | `node cli/agent-demo.js --fresh` | voir un agent finir le parcours |
| CLI | `node cli/picbird.js <commande> [--json]` | agent externe, scripts, `--json` pour du machine |
| MCP | `node cli/mcp.js` (stdio) | client MCP (Vibe, Claude Desktop, …) : 16 outils `picbird_*` |

Config MCP client (exemple) :

```json
{
  "mcpServers": {
    "picbird": { "command": "node", "args": ["/absolu/vers/pic-bird/cli/mcp.js"] }
  }
}
```

## Quickstart CLI

```bash
node cli/picbird.js status                                   # état du parcours

# Plan de Table : calculer un placement optimal puis le valider
P=$(node cli/picbird.js plan solve 0 --json | jq -r .placement)
node cli/picbird.js plan validate 0 --placement "$P"         # enregistre si seuil atteint

# Parking Panic : pilote automatique puis rejoue le script
S=$(node cli/picbird.js parking auto 0 --json | jq -r .script)
node cli/picbird.js parking drive 0 --script "$S"            # garé -> niveau enregistré

# Créneau en pilotage itératif (lire l'état, décider, enchaîner)
node cli/picbird.js parking drive 2 --script "0.4:up" --state-out /tmp/s.json --json
node cli/picbird.js parking drive 2 --script "0.3:down" --state-in /tmp/s.json --state-out /tmp/s2.json --json

node cli/picbird.js catchbird photo 120                      # enregistrer un record (objectif 100 pts)
```

Toutes les commandes : `--json` (sortie JSON), `--save <fichier>` (sauvegarde).
Détail complet : `cli/README.md`.

## Formats d'échange

- **Placement** (Plan de Table) : `"0:0:0,1:0:1,..."` = `invité:table:siège`
  (ou JSON). `plan show <n>` donne les invités/relations d'un niveau.
- **Script de conduite** (Parking Panic) : segments `"durée:cmd+cmd+..."`
  séparés par `;`. Commandes : `up` (accélérer), `down` (freiner),
  `left`/`right` (volant), `hand` (frein à main), `gear` (AV/AR à l'arrêt).
  Ex : `"2.0:up; 0.6:up+left; 0.8:; 0.5:down; 0.2:gear; 1.5:up"`.
  Simulation à dt = 1/60 s, déterministe avec `--seed N`.

## Sauvegarde (progression)

Fichier JSON à la racine par défaut (`picbird-save.json`), surchargeable par
`--save <fichier>` ou `$PICBIRD_SAVE`. C'est l'équivalent du `localStorage`
web — échangeable avec le navigateur :

```bash
node cli/picbird.js save export save.json    # CLI -> fichier
node cli/picbird.js save import save.json    # fichier -> CLI
```

(côté navigateur, exporter le `localStorage` :
`copy(JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('picbird.')).map(k=>[k,localStorage.getItem(k)]))))`)

## Règles du parcours (débloquages)

Un jeu se débloque quand le précédent est réussi : Catch Bird (record ≥ 100 pts)
→ Plan de Table (3/3 niveaux, ambiance ≥ seuil) → Parking Panic (5/8 niveaux,
`cleared`). `status` affiche l'état courant.

## Outils MCP exposés

`picbird_status` · `picbird_save_show/_reset/_export/_import` ·
`picbird_plan_levels/_show/_score/_solve/_validate` ·
`picbird_parking_levels/_state/_drive/_solve` · `picbird_catchbird_status/_photo`

(chacun prend un argument optionnel `save` = chemin de la sauvegarde)

## Comment c'est fait (pour modifier)

- La logique des jeux est **partagée** web/agent : `src/js/plan-de-table/scoring.js`
  (scoring pur) et `src/js/parking-panic/sim.js` (boucle de jeu autonome,
  `createSim(level).step(dt)`) sont utilisés à la fois par les pages web et par
  la CLI/MCP.
- `cli/core.js` charge les fichiers `<script>` originaux dans un contexte `vm`
  Node (`localStorage` émulé par le fichier de sauvegarde, `Math.random` seedable).
- `cli/picbird.js` = CLI, `cli/mcp.js` = serveur MCP stdio (JSON-RPC pur, sans SDK),
  `cli/agent-demo.js` = agent de démo, `cli/solve-in-context.js` = recherche de
  trajectoire exécutée dans le vm.
- Skill Vibe pour agent dans ce repo : `.vibe/skills/picbird/SKILL.md`.
