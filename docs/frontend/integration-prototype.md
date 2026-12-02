# Historique de l’intégration de la maquette IAGORA

> **Document historique.** Depuis la migration vers HeroUI, la maquette n'est plus la
> référence visuelle de la console. Ce document reste utile pour le contenu fonctionnel des
> écrans, pas pour leur apparence. Le système d'interface actuel est décrit dans
> [heroui.md](heroui.md).

État courant et écarts restant à traiter : [conformité à la maquette](prototype-conformity.md).
Les lots ci-dessous décrivent les étapes historiques ; leurs limites initiales
ne doivent pas être interprétées comme l’état actuel de l’application.

Référence historique : `Anjara7697/iagora-prototype`, commit
`92bac023d5d75286e1bf6d4d2540cb221c26b265` (export HTML autonome).
Implémentation : Next.js dans `frontend/`, depuis la branche `dev`.

## Premier lot : socle et prospects

- Couleurs, typographie Instrument Sans / IBM Plex Mono, navigation latérale,
  en-tête, cartes, badges et menu mobile repris de la maquette.
- Polices extraites des ressources embarquées du prototype et servies localement
  dans `public/fonts` ; aucune requête vers Google Fonts au démarrage.
- Connexion avec `POST /auth/login` et utilisateur courant avec `GET /auth/me`.
  Les rôles sont ceux de l'API : `ADMIN`, `ADVISOR`, `VIEWER`.
- Prospects : pipeline et table, recherche, filtres étape/campagne, pagination,
  états chargement/vide/erreur et nouvelle tentative.
- Un prospect multicampagne peut apparaître dans plusieurs colonnes ; chaque
  colonne compte les prospects de la page, pas l'ensemble de la base. Les étapes
  proches sont regroupées (qualification, échanges, rendez-vous…) ; le badge
  conserve l'étape précise. Le filtre campagne sélectionne les prospects, et
  les rattachements retournés par l'API restent tous visibles.
  Les scores affichés restent ceux des rattachements retournés par l'API.
- Fiche : identité, consentement, profil, étapes et scores, historique,
  conversation et décisions existantes. L'accès observateur et la désinscription
  désactivent le lancement de l'agent. L'API reste l'autorité pour les droits.

Les données fictives et commandes de démonstration du prototype ne sont pas
introduites dans les pages connectées. Les autres modules de la console existante
restent accessibles ; leur intégration détaillée suit dans les prochains lots.
La maquette n'est pas injectée comme HTML ni exécutée dans une iframe.

## Deuxième lot : conversations

- Page **Conversations** (boîte de réception) : liste filtrable (statut, responsable, canal, recherche
  nom/email) et conversation sélectionnée avec fiche de transfert, fil des messages et sources.
  Actions : répondre en tant que conseiller, prendre la main, rendre la main à l'agent, relancer l'agent,
  clôturer. Accès observateur et prospect désinscrit : lecture seule.
- Pastille du menu : nombre de conversations en attente d'un conseiller.
- API : `GET /conversations` renvoie le prospect (nom, étape, score) et accepte `status`, `channel`, `q`,
  `advisor_id`, `unassigned`.
- Écart assumé avec la maquette : le **mode assisté** (brouillons de l'agent à valider avant envoi, arrêt
  d'urgence) n'existe pas encore côté API ; il fait l'objet du lot suivant (page « À traiter »). Les messages
  sont pour l'instant enregistrés dans la conversation sans être expédiés (connecteurs à venir).

## Troisième lot : mode assisté et « À traiter »

- Page **À traiter** : brouillons à valider, escalades, lacunes de la base de connaissances et incidents, avec
  filtres par type (compteurs), priorité, recommandation de l'agent (pourquoi, sources, confiance, risque) et
  actions *Approuver*, *Modifier*, *Régénérer*, *Refuser (motif)*. Elle remplace la page « Transferts ».
- **Mode de l'agent** dans le menu latéral : mode assisté par défaut et *arrêt d'urgence* (passage en manuel) ; la
  reprise se fait en mode assisté. Le mode automatique n'est accessible qu'à l'API (administrateur).
- Conversations : les brouillons apparaissent dans le fil avec leur statut ; « Relancer l'agent » est désactivé tant
  qu'un brouillon attend.
- Écarts assumés avec la maquette : « Approuver et envoyer » devient « Approuver » (aucun envoi réel avant les
  connecteurs), pas de pied de message automatique, pas de raccourcis clavier, pas de doublons ni d'incidents
  d'intégration (aucune donnée côté API), pas de vue « Traités aujourd'hui ».

## Quatrième lot : base de connaissances

- Page **Base de connaissances** (groupe « Agent » du menu) : documents, détail par section, ajout et modification
  (administrateur), test d'une question avec scores et seuil, recalcul des vecteurs, avertissements (embeddings non
  configurés, modèle changé). Voir `docs/rag.md`.
- Migration 0007 : `kb_documents.source_text` conserve le texte source.

## Cinquième lot : simulateur

- Le simulateur reprend le design : prospect simulé (étape, score, consentement), **messages types** (durée, prix,
  financement hors base, rendez-vous, situation sensible, désinscription…), conversation avec brouillons, panneau
  « Décision de l'agent » (justification, trace, scores, sources, confiance) et historique des tours.
- Un brouillon peut être approuvé ou refusé sur place ; il reste traitable dans « À traiter ».

## Sixième lot : campagnes

Les campagnes ont leur place dédiée, dans le menu « Pilotage ».

- **Liste** : cartes par campagne (statut, programmes visés, sources, dates) avec chiffres clés (prospects, chauds,
  rendez-vous, convertis), filtre par statut.
- **Fiche** : entonnoir par étape, niveaux d'intérêt, prospects par source, score moyen ; lien « Voir les prospects »
  (la liste des prospects accepte `?campaign=ID`).
- **Création et modification** (administrateur) : nom, description, statut, dates, programmes visés, sources ;
  activer et désactiver ; ajouter ou retirer une source (refusé si des prospects en proviennent).
- API : `GET /targets`, `GET /campaigns/overview`, `GET /campaigns/{id}/stats`, `POST` et `DELETE`
  `/campaigns/{id}/sources`, et `target_codes` dans `PATCH /campaigns/{id}`.

## Validation

Dans `frontend/` :

```sh
npm ci
npm run lint
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
```

Les tests navigateur utilisent une API simulée pour les erreurs, sessions,
multirattachement, filtres, pagination, accès observateur et mobile.
Ils démarrent le frontend sur le port 3100. Dans le cloud, Chromium système
peut être utilisé sans téléchargement :

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm run test:e2e
```

Par défaut, les tests démarrent le serveur de développement (`npm run dev`). La CI les lance sur la
version de production, servie comme dans l'image Docker : chaque page est compilée une seule fois, ce
qui évite les dépassements de délai sous charge et divise la durée par deux et demi environ. Pour faire
de même en local, après `npm run build` :

```sh
PLAYWRIGHT_PRODUCTION=1 npm run test:e2e
```

**Parcours contre le vrai backend** (`tests-api/`, configuration `playwright.api.config.ts`) : aucune API
simulée. Connexion réelle, prospect créé par l'API puis lu dans sa fiche, et passage sur chaque écran sans
erreur d'API. La CI le lance dans le job `e2e-api` (PostgreSQL et MongoDB réels). En local, avec l'API
démarrée sur une base de test et un compte administrateur de test :

```sh
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000/api/v1 npm run build
E2E_ADMIN_USER=… E2E_ADMIN_PASSWORD=… PLAYWRIGHT_PRODUCTION=1 npx playwright test -c playwright.api.config.ts
```

Pour un essai réel, démarrer les services et l'API selon le README, puis
`npm run dev` dans `frontend/`. Utiliser un compte créé avec la CLI backend.
`NEXT_PUBLIC_API_URL` doit désigner l'API accessible au navigateur ; en local
la valeur par défaut est `http://localhost:8000/api/v1`.
Le backend autorise par défaut l'origine `http://localhost:3000`.

## Suite du développement

Consulter le [bilan courant de conformité](prototype-conformity.md) : écarts traités,
modules fonctionnels restants, contradictions entre sources et priorités de continuation.
