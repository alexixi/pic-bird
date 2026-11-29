---
name: picbird
description: Piloter la plateforme de mini-jeux Pic'Bird (Catch Bird, Plan de Table, Parking Panic) sans navigateur, via la CLI `cli/picbird.js` ou le serveur MCP `cli/mcp.js` — lire la progression, valider des niveaux, conduire une voiture. À charger quand l'utilisateur veut jouer à Pic'Bird, faire progresser un agent dans le parcours, ou inspecter l'état des jeux par script.
---

# Pic'Bird — piloter les jeux par un agent

Pic'Bird est une plateforme web de mini-jeux (hub dans `src/`). Les vrais moteurs
des jeux sont réutilisables hors navigateur : une CLI Node (zéro dépendance) et un
serveur MCP stdio les exposent à un agent.

## Deux interfaces au choix

- **CLI** : `node cli/picbird.js <commande> [--json] [--save <fichier>]`
  (voir `cli/README.md` pour le détail ; `--json` pour une sortie machine)
- **MCP** : `node cli/mcp.js` (JSON-RPC stdio, 16 outils `picbird_*`) — à
  connecter comme serveur MCP dans la config du client.
- **Démo** : `node cli/agent-demo.js --fresh` fait terminer tout le parcours
  par un agent, sans intervention.

## Sauvegarde

La progression se lit/écrit dans un fichier JSON (équivalent du `localStorage`
web) : `./picbird-save.json` par défaut, ou `--save <fichier>` / `$PICBIRD_SAVE`.
`save export <fichier>` / `save import <fichier>` permettent d'échanger avec le
navigateur (dans la console web :
`JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('picbird.')).map(k=>[k,localStorage.getItem(k)])))`).

## Workflow type pour finir le parcours

```bash
node cli/picbird.js status                       # état du parcours
node cli/picbird.js catchbird photo 120          # enregistrer un record (objectif 100 pts)
P=$(node cli/picbird.js plan solve 0 --json | jq -r .placement)
node cli/picbird.js plan validate 0 --placement "$P"   # idem niveaux 1 et 2
node cli/picbird.js parking auto 0               # pilote automatique -> script
S=$(node cli/picbird.js parking auto 0 --json | jq -r .script)
node cli/picbird.js parking drive 0 --script "$S"      # rejoue le script, enregistre le chrono
```

- **Plan de Table** : `plan levels|show|score|solve|validate`. Placement =
  `"0:0:0,1:0:1,..."` (invité:table:siège). `solve` calcule un placement optimal
  (ambiance ~87-92 %), `validate` l'enregistre si le seuil est atteint.
- **Parking Panic** : `parking levels|state|drive|solve|auto`.
  - `auto <n>` : pilote automatique (pure pursuit) — réussit les places en
    bataille/épi (niveaux 0, 1, 3, 4).
  - `drive <n> --script S` : rejoue un script `"1.0:up; 0.5:up+left; 0.8:; 0.4:down; 0.2:gear; 1.2:up"`
    (up=accélérer, down=freiner, left/right=volant, hand=frein à main, gear=AV/AR).
    Si la voiture est garée 1 s dans la place, le niveau est enregistré.
  - Pilotage **itératif** (créneaux) : chaîner `drive` avec `--state-in F --state-out F`
    — lire l'état (position/cap/vitesse), décider du prochain segment, répéter.
  - `solve <n>` : beam search, utile comme point de départ.
  - `state <n>` : état initial du niveau (départ, place cible, obstacles).
- `parking drive` est déterministe avec `--seed N` (trafic reproductible).

## Règle du parcours

Un jeu se débloque quand le précédent est réussi : Catch Bird (record ≥ 100 pts),
Plan de Table (3/3 niveaux), Parking Panic (5/8 niveaux, `cleared`). Voir
`status` pour l'état courant.
