# Sentinelle Jobs

Sentinelle Jobs est une application de veille emploi dédiée aux entreprises technologiques.

Le principe est simple:

1. récupérer des listes d'entreprises tech
2. visiter automatiquement leurs pages carrières
3. détecter les offres liées aux technologies de l'information
4. stocker le résultat dans une base locale
5. afficher les postes dans un dashboard filtrable
6. refaire une vérification au moins une fois par jour

## Ce que fait le projet

Le projet ne se contente pas de lister des entreprises.

Il essaie de reproduire un vrai flux de veille:

- découverte des entreprises depuis plusieurs sources
- détection des pages `careers`, `jobs`, `carrières`, `recrutement`
- extraction des offres via HTML, JSON-LD ou certains ATS connus
- filtrage des postes pour ne garder que les rôles TI / informatique
- suivi de l'état des offres: `nouvelle`, `existante`, `supprimee`
- affichage dans un dashboard web

## Types de postes ciblés

Le filtrage garde prioritairement les rôles liés à l'informatique, par exemple:

- développeur / développeuse
- software engineer
- backend / frontend / full stack
- devops / sre / cloud
- data / IA / machine learning
- QA / tests / automatisation
- sécurité / cybersécurité
- support technique / infrastructure / administration systèmes
- product owner / product manager technique

## Architecture

### 1. Collecte des entreprises

- [scripts/aqt-scraper.mjs](/Users/mishaelwontcheu/Documents/sentinelle/scripts/aqt-scraper.mjs)
  récupère une première liste d'entreprises technologiques
- [scripts/saaspasse-scraper.mjs](/Users/mishaelwontcheu/Documents/sentinelle/scripts/saaspasse-scraper.mjs)
  récupère une deuxième liste d'entreprises technologiques à partir d'un sitemap et de fiches JSON-LD

### 2. Scan des carrières

- [scripts/aqt-jobs-scan.mjs](/Users/mishaelwontcheu/Documents/sentinelle/scripts/aqt-jobs-scan.mjs)
  visite les sites officiels, cherche les pages carrières et extrait les postes TI

### 3. Orchestration et stockage

- [backend/jobs_backend.py](/Users/mishaelwontcheu/Documents/sentinelle/backend/jobs_backend.py)
  orchestre la synchronisation, fusionne les sources, stocke les données dans SQLite et prépare le payload du dashboard

### 4. Interface

- [app/page.tsx](/Users/mishaelwontcheu/Documents/sentinelle/app/page.tsx)
  rend le dashboard avec un snapshot initial stable
- [app/api/jobs/route.ts](/Users/mishaelwontcheu/Documents/sentinelle/app/api/jobs/route.ts)
  expose les données du backend au front
- [components/dashboard.tsx](/Users/mishaelwontcheu/Documents/sentinelle/components/dashboard.tsx)
  affiche les offres, les filtres et les métriques principales
- [lib/types.ts](/Users/mishaelwontcheu/Documents/sentinelle/lib/types.ts)
  définit les types partagés
- [lib/date-format.ts](/Users/mishaelwontcheu/Documents/sentinelle/lib/date-format.ts)
  gère le formatage de dates déterministe pour éviter les erreurs d'hydratation

## Stockage

### Base principale

- [data/sentinelle.sqlite3](/Users/mishaelwontcheu/Documents/sentinelle/data/sentinelle.sqlite3)

La base contient au minimum:

- les entreprises suivies
- les offres détectées
- l'état actif/supprimé des offres
- l'historique minimal des synchronisations

### Snapshot local

- [jobs/jobs-data.json](/Users/mishaelwontcheu/Documents/sentinelle/jobs/jobs-data.json)

Ce fichier sert de snapshot initial pour le rendu de la page. Ensuite, le dashboard se rafraîchit via l'API.

## Fonctionnement du refresh quotidien

Le backend essaie de maintenir un rythme simple et robuste:

- au moins une vérification par jour
- conservation de l'état précédent si un scrape du jour échoue
- recalcul du payload après chaque synchronisation

Le dashboard affiche aussi:

- la dernière synchronisation terminée
- la cadence de refresh
- la prochaine échéance de vérification

## Filtres du dashboard

Le dashboard permet déjà de filtrer les offres par:

- recherche texte
- source
- entreprise
- statut
- date de publication
- date limite de candidature
- ordre de tri

## Commandes

### Récupérer la première liste d'entreprises

```bash
npm run scrape:aqt
```

### Récupérer la deuxième liste d'entreprises

```bash
npm run scrape:saaspasse
```

### Lancer une synchronisation complète

```bash
npm run jobs:sync
```

### Afficher le payload courant

```bash
npm run jobs:payload
```

### Lancer l'application en local

```bash
npm run dev
```

Puis ouvrir:

- [http://localhost:3000](http://localhost:3000)

### Vérifier le build

```bash
npm run build
```

## Structure des sorties

Quelques fichiers utiles générés par le pipeline:

- [output/aqt-companies-detailed.json](/Users/mishaelwontcheu/Documents/sentinelle/output/aqt-companies-detailed.json)
- [output/saaspasse-companies-detailed.json](/Users/mishaelwontcheu/Documents/sentinelle/output/saaspasse-companies-detailed.json)
- [output/aqt-it-jobs-report.json](/Users/mishaelwontcheu/Documents/sentinelle/output/aqt-it-jobs-report.json)
- [output/saaspasse-it-jobs-report.json](/Users/mishaelwontcheu/Documents/sentinelle/output/saaspasse-it-jobs-report.json)
- [output/aqt-it-jobs-summary.md](/Users/mishaelwontcheu/Documents/sentinelle/output/aqt-it-jobs-summary.md)
- [output/saaspasse-it-jobs-summary.md](/Users/mishaelwontcheu/Documents/sentinelle/output/saaspasse-it-jobs-summary.md)

## Notes importantes

- certains sites carrières sont très structurés, d'autres beaucoup moins
- certaines entreprises renvoient vers LinkedIn ou des portails externes, ce qui peut ajouter du bruit
- certaines pages marketing ressemblent à des offres et demandent encore un nettoyage heuristique plus strict
- le projet privilégie aujourd'hui la couverture et la fraîcheur des données avant un nettoyage parfait

## Prochaines améliorations possibles

- renforcer le filtre anti faux positifs
- ajouter Telegram pour les nouvelles offres / suppressions
- historiser davantage les changements
- ajouter des filtres par spécialité IT
- ajouter un score de confiance par offre détectée
