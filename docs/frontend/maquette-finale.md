# Maquette finale de la console et guide d’intégration

> **Document historique.** Depuis la migration vers HeroUI, la maquette n'est plus la
> référence visuelle de la console. Ce document reste utile pour le contenu fonctionnel des
> écrans, pas pour leur apparence. Le système d'interface actuel est décrit dans
> [heroui.md](heroui.md).

Ce document accompagne la page **« Maquette finale »** du dossier interface
(artefact Claude « IAGORA — Dossier interface »). Il est écrit pour qu’une
personne ou un autre assistant de code puisse terminer l’intégration **sans
contexte préalable**. Il décrit l’état visé, ce qui est déjà dans le code, et ce
qu’il reste à faire écran par écran.

État au 24 octobre 2026, branche `feat/ui-audit-lots-a-e` (créée depuis `dev`).

## 1. Règles à respecter

Elles viennent de `AGENTS.md` et ne se discutent pas :

- Ne jamais committer sur `dev` ni `main` : une branche par sujet, créée depuis
  `dev` à jour, puis une Pull Request vers `dev`. **Ne jamais merger ni déployer.**
- Avant toute PR, dans `frontend/` : `npm run lint && npm run typecheck && npm run build`,
  puis `npx playwright test` (Chromium : variable
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` si besoin).
- Backend modifié : `ruff check .`, `ruff format --check .`, `mypy`, `pytest` dans `backend/`.
- Aucun secret dans Git, le code ou les journaux.
- L’interface n’invente aucune donnée : chaque chiffre affiché vient de l’API.
  Les chiffres de la maquette sont **fictifs** et servent seulement à montrer la mise en page.
- L’API reste l’autorité pour les droits (`ADMIN`, `ADVISOR`, `VIEWER`) : masquer
  un bouton ne remplace jamais un contrôle côté serveur.

## 2. Système visuel

Depuis la branche `feat/ui-heroui-v3`, la console repose sur **HeroUI v3** (React Aria,
Tailwind CSS v4, icônes Lucide) avec le thème IAGORA, décrit dans le design system
« IAGORA » (artefact Claude, `tokens.json`). Une seule feuille de style,
`frontend/src/app/heroui.css`, importée par `app/layout.tsx` : preflight et utilitaires
Tailwind, HeroUI, polices locales, puis le **thème IAGORA** (`:root` déclare les
variables lues par HeroUI : `--background`, `--surface`, `--accent`, `--agent`,
`--level-cold`…). C'est la seule source des couleurs, rayons et ombres.

Les écrans sont écrits en composants HeroUI et en classes Tailwind ; les briques
communes sont dans `frontend/src/components/ds/` (`layout.tsx` : `Screen`, `PageHeader`,
`Panel`, `KpiCard`, `EmptyPanel`… ; `controls.tsx` : `Btn`, `LinkButton`, `Field`,
`TextInput`, `NativeSelect`, `Check`, `Tag`, `Segmented`, `FilterChip`… ; `settings.tsx`,
`badges.tsx`). Ne pas écrire de code hexadécimal dans un écran : utiliser une classe
du thème (`bg-surface`, `text-muted`, `bg-agent-soft`…).

| Rôle | Variables du thème |
|---|---|
| Texte | `--foreground`, `--muted` |
| Fonds | `--background`, `--surface`, `--surface-secondary/tertiary`, `--overlay` |
| Bordures | `--border`, `--separator`, `--field-border` (3:1) |
| Action | `--accent`, `--accent-soft`, `--accent-soft-foreground` |
| Agent | `--agent`, `--agent-soft`, `--agent-soft-foreground` |
| États | `--success*`, `--warning*`, `--danger*` (plein, `-soft`, `-soft-foreground`) |
| Intérêt | `--level-cold`, `--level-warm`, `--level-hot`, `--level-very-hot` (remplissages) |
| Ombres | `--surface-shadow`, `--field-shadow`, `--overlay-shadow` |

Règles de sens :

- **Le rouge (`danger`) est réservé** à ce qui bloque ou interdit : désinscription,
  erreur, incident, arrêt d’urgence, suppression. Jamais pour « très chaud » ni pour un
  chiffre en baisse.
- L’intérêt a sa propre échelle de chaleur, distincte de l’avertissement : jauge à
  quatre barres (`HeatMeter`) et mot (« Chaud »). Seul « Très chaud » est une puce pleine.
- Le violet (`agent`) signale ce qui vient de l’agent (recommandation, lacune de la base) ;
  il n’est jamais la couleur d’un bouton.

Typographie : Instrument Sans (texte), IBM Plex Mono (chiffres, scores, identifiants,
libellés en capitales), servies localement depuis `public/fonts`. Six tailles :
28 (titre de page), 20, 16, 14 (texte), 13, 12. Rayons : 12 px pour boutons, champs et
cartes, 8 px pour les puces. Icônes : Lucide (`lucide-react`), décoratives (`aria-hidden`).

Composants et classes à réutiliser :

| Besoin | Classe ou composant |
|---|---|
| En-tête de page | `.page-heading` > `.eyebrow` (« Travail · … ») + `h1` + `p.muted`, actions à droite |
| Carte | `.ui-card` (padding 20 px, rayon 12 px, ombre de repos) ; nouveau code : `Card` HeroUI |
| Chiffres clés | `.kpis.kpis-wide` > `.kpi` |
| Barres de répartition | `.bar-row` > `span` + `.bar > div` + `.mono` |
| Bouton principal | `button.primary`, lien `a.button-link.primary-link` |
| Bouton danger | `button.danger` (fond rouge pâle, texte rouge) |
| Choix exclusif sur une ligne | `.segmented` (voir `Chips segmented` dans `conversations/page.tsx`) |
| Bascules non exclusives | `.chips` |
| Vue Pipeline / Table | `.view-switch` |
| Filtres repliables | `.filters` + `.filters-more` + `.filters-advanced` + `.filters-chips` (voir `prospects/page.tsx`) |
| Tableau large | l’envelopper dans `div.table-scroll` (`role="region"`, `tabIndex={0}`, `aria-label`) |
| États | `Loading`, `Pager`, `StageBadge`, `ScoreBadge`, `LevelBadge`, `DemoBadge` dans `components/ui.tsx` (puces HeroUI dans `components/ds/badges.tsx`) |
| Notification après une action | `toast` de `@heroui/react` (zone montée une fois par `components/ds/Toaster.tsx`) |
| Formulaires de réglages | `Section`, `Field`, `Toggle`, `Feedback` dans `components/forms.tsx` |
| Erreurs | `ApiError.message` est déjà lisible (voir `humanError` dans `lib/api.ts`) |

Mobile (moins de 720 px) : cibles tactiles d’au moins 44 px (déjà en CSS),
aucun défilement horizontal de la page, tableaux dans un cadre défilant, en-tête
sur une seule ligne (menu ☰, titre, « à traiter », avatar).

## 3. Cadre commun (fait)

- Menu en quatre groupes (`components/AppShell.tsx`, `NAV_GROUPS`). Les écrans
  pas encore codés ont `soon: true` et apparaissent dans la ligne repliée
  « À venir ». **Quand un écran est codé**, remplacer `soon: true` par son `href` :
  il quitte automatiquement « À venir ».
- Menu du compte sur l’avatar (nom, rôle, Mon compte, Déconnexion).
- Salutation au prénom (`firstNameOf`) ; carte de l’agent et bouton « Arrêt d’urgence ».

## 4. État de chaque écran

| Écran | Route | Fichier | État |
|---|---|---|---|
| Aujourd’hui | `/` | `app/page.tsx` | Fait : grille en 3 colonnes, prochains rendez-vous, règles des parcours (règle 27 de `heroui.md`) |
| À traiter | `/todo` | `app/todo/page.tsx` | Ajusté : contexte et brouillon accessibles plus tôt, actions de décision conservées, compteur dans la file ; couleurs partagées avec la console |
| Conversations | `/conversations` | `app/conversations/page.tsx` | Fait : filtres compacts |
| Prospects | `/prospects` | `app/prospects/page.tsx` | Fait : filtres repliés, pipeline par 100 avec repères de défilement |
| Fiche prospect | `/prospects/[id]` | `app/prospects/[id]/page.tsx` | Fait : en-tête et actions, quatre onglets dans l’adresse, panneaux pour modifier (règles 23 à 25 de `heroui.md`) |
| Import CSV | `/prospects/import` | `app/prospects/import/page.tsx` | Conforme |
| Campagnes | `/campaigns` | `app/campaigns/page.tsx` | Conforme |
| Fiche campagne | `/campaigns/[id]` | `app/campaigns/[id]/page.tsx` | Fait : chiffres d’abord, réglages en bas |
| Nouvelle campagne | `/campaigns/new` | `app/campaigns/new/page.tsx` | Conforme |
| Knowledge Base | `/knowledge` | `app/knowledge/page.tsx` | Fait : action d’ajout alignée, réglages techniques repliés, recherche des documents, filtre des documents communs et accès direct aux demandes à compléter |
| Intégrations | `/integrations` | `app/integrations/page.tsx` | Fait : libellés au-dessus des champs, serveurs IMAP/SMTP regroupés, états de test et modifications non enregistrées distingués |
| Paramètres | `/settings` | `app/settings/page.tsx` | Conforme |
| Équipe | `/team` | `app/team/page.tsx` | Conforme |
| Mon compte | `/account` | `app/account/page.tsx` | Conforme |
| Simulateur | `/simulator` | `app/simulator/page.tsx` | Fait : accès via Paramètres → Tests et démonstration, indicateur persistant, contexte des réglages partagés explicite |
| Connexion | `/login` | `app/login/page.tsx` | Conforme |
| Rendez-vous | `/appointments` | `app/appointments/page.tsx` | Consultation livrée (section 5.1), harmonisée : agenda par jour, filtres dans la barre (règle 26 de `heroui.md`) |
| Tableau de bord | `/dashboard` | `app/dashboard/page.tsx` | Fait (section 5.2) : étapes atteintes, export CSV de la synthèse |
| Analyses | `/analytics` | `app/analytics/page.tsx` | Fait (section 5.3) : délais, brouillons, motifs de refus, couverture, conversion |
| Agent | `/agent` | à créer | **À créer** (section 5.4) |
| Analytics | `/analytics` | à créer | **À créer** (section 5.3) |
| Agent | `/agent` | `app/agent/page.tsx` | Fait (section 5.4) : état et arrêt d’urgence, modes, activité sur 7 jours, intégrations (administrateur) |

Pour chaque nouvel écran, ajouter aussi son titre et sous-titre dans
`pageTitle` / `pageSubtitle` (`lib/labels.ts`), sinon l’en-tête affiche un titre générique.

## 5. Écrans complémentaires

Ces rubriques proviennent de la maquette initiale ; leur périmètre peut évoluer
selon les besoins réels. Rendez-vous est disponible en consultation. Pour les
prochains écrans, partir des données et contrats API vérifiés, puis développer
la vue et ses tests navigateur. Dashboard et Analytics peuvent être regroupés
dans un espace de pilotage plutôt que reproduits à l’identique.

### 5.1 Rendez-vous (`/appointments`, groupe Travail) — consultation livrée

Une liste chronologique remplace les tableaux de la maquette : prospect, conseiller,
début, fin, statut enregistré et lien visio disponible. Les dates sont affichées dans
le fuseau du navigateur, indiqué au-dessus de la liste. Les prospects fictifs portent
leur badge et peuvent être masqués.

« À venir » inclut les rendez-vous dont la fin est supérieure ou égale à l’heure
courante (y compris ceux en cours), par début croissant puis identifiant. « Passés »
affiche les autres par début décroissant puis identifiant décroissant. La date ne
modifie jamais le statut : un rendez-vous passé peut encore être « Planifié ».

`GET /appointments?when=upcoming|past&status=&advisor_id=&demo=all|exclude&limit=&offset=`
renvoie une page SQL, sans appeler Google ou Zoom. Tous les rôles authentifiés ont
accès en lecture. Le conseiller arrive sur « Mes rendez-vous » ; les autres rôles
voient tous les rendez-vous. Les filtres et la pagination sont conservés dans l’URL.
Changer un filtre remet la pagination au début. L’export, la création et la
modification ne font pas partie de ce premier lot. Le rappel de la veille (D-47),
puis l’annulation et la clôture par le conseiller (D-60, voir `docs/calendar.md`) sont
venus ensuite.

Les créneaux proposés restent dans les conversations : ils ne sont pas transformés
en réservations fictives. Aucune campagne n’est attribuée rétroactivement au
rendez-vous (le modèle actuel ne mémorise pas ce rattachement). Les modifications
faites directement dans l’agenda externe ne sont pas synchronisées dans cette liste.
Les liens visio sont limités aux adresses HTTP(S) ; aucun lien n’est inventé en cas
d’absence. Les filtres restent utilisables si la liste des conseillers échoue.

### 5.2 Dashboard (`/dashboard`, groupe Pilotage) — livré

Livré avec `GET /dashboard/overview?days=7|30|90`. Choix du responsable du projet : les étapes
sont comptées **atteintes** (historique des étapes ; un prospect perdu après un rendez-vous reste
compté dans « Rendez-vous planifiés »), et l’export CSV contient la **synthèse** (chiffres clés,
entonnoir, répartitions), construite à partir des chiffres affichés.

Contenu : période (7, 30, 90 jours), export CSV, 4 chiffres clés (leads reçus,
qualifiés par l’agent, rendez-vous planifiés, inscrits), bandeau d’incident si
une source n’apporte plus de leads, puis trois colonnes : entonnoir (avec % de
l’étape précédente), répartition par programme, répartition par source.

Données : `GET /dashboard/summary` fournit déjà l’entonnoir sur 30 jours
(`funnel`, `leads`) ; les incidents viennent de `GET /todo?kind=incident`.
API à créer ou étendre : paramètre `days`, répartitions par programme
(`target_code`) et par source (`source_id`), nombre d’inscrits (étape `converted`).
Les totaux par programme et par source doivent être égaux au total de l’entonnoir.

### 5.3 Analytics (`/analytics`, groupe Pilotage) — livré

Livré avec `GET /analytics?days=7|30|90`. Choix du responsable du projet : le délai de première
réponse est mesuré jusqu’à la **réponse réellement envoyée** (validation comprise), avec en précision
le temps de **rédaction de l’agent** ; la couverture compte les **questions lues par l’agent** traitées
sans transfert « question hors base » ; les motifs de refus, saisis librement, sont **listés et
regroupés quand ils sont identiques**. « Escalades utiles » reste « Pas encore mesuré ».

Contenu : période ; 4 indicateurs (délai médian de première réponse, confiance
moyenne des brouillons, couverture de la Knowledge Base, escalades utiles) ;
devenir des brouillons (générés, validés sans modification, validés après
modification, refusés) ; motifs de refus ; conversion par étape.

Données : les brouillons ont un statut (`pending`, `approved`, `rejected` avec
motif, `superseded`) et une `confidence` (voir `backend/app/services/drafts.py`,
`schemas/todo.py`). **À vérifier avant de coder** : la distinction « validé avec ou
sans modification » et les motifs de modification ne sont peut-être pas enregistrés.
Si une donnée manque, afficher la carte en pointillé « Pas encore mesuré »
(comme « Escalades utiles » dans la maquette) plutôt qu’un chiffre inventé.
API à créer : `GET /analytics?days=`.

### 5.4 Agent (`/agent`, groupe Intelligence) — livré

Choix du responsable du projet : l’écran propose seulement l’**arrêt d’urgence** et la **reprise en
mode assisté** (mêmes confirmations que le menu du compte). Le mode Automatique est décrit en
lecture (« réservé à l’administrateur, non activable depuis la console ») : la validation humaine
reste la règle. L’activité sur 7 jours vient de `GET /dashboard/activity?days=7`.

Contenu : état actuel et « Arrêt d’urgence » ; mode de fonctionnement (Assisté,
Manuel, Automatique) ; ce que l’agent fait (lecture seule, avec lien vers
Paramètres › Agent et relances) ; activité sur 7 jours ; état des intégrations.

Données existantes : `GET/PUT /agent/mode` (déjà utilisé par
`components/AgentModeCard.tsx` : réutiliser sa logique et ses confirmations),
`GET /dashboard/summary` (`activity`, tous les rôles), `GET /integrations/email`
et `GET /settings` (**administrateur seulement** : pour un conseiller ou un
observateur, masquer l’état des intégrations au lieu d’afficher une erreur).
Le mode Automatique reste réservé à l’administrateur et désactivé par défaut. Ne pas dupliquer les réglages de Paramètres : lien vers eux.

## 6. Méthode conseillée

1. Partir de `dev` à jour (ou de `feat/ui-audit-lots-a-e` si elle n’est pas encore mergée).
2. Une branche et une PR par écran à créer (`feat/console-appointments`, etc.).
3. API d’abord, avec tests ; puis écran ; puis entrée de menu (`soon` → `href`).
4. Vérifier sur bureau (1440 px) et mobile (390 px) : aucune barre de défilement
   horizontale sur la page, toutes les données viennent de l’API, états
   chargement / vide / erreur présents.
5. Lint, typecheck, build, Playwright ; captures avant/après dans la PR.

## 7. Dette connue

- La page de connexion garde deux teintes propres (fond sombre et halos) écrites dans
  ses classes : à reprendre si le thème sombre arrive.
- Les tests Playwright tournent sur bureau ; quelques scénarios ne sont pas
  prévus pour 390 px (liste des campagnes, pagination des prospects).

## 8. Ajustement du parcours de validation après comparaison visuelle

Référence complémentaire : export utilisateur `IAGORA — Dossier interface.html`
(28 planches, dont les vues mobiles). Cette référence guide la comparaison ; les
améliorations d’usage déjà retenues ne sont pas annulées pour reproduire une capture.

Sur « À traiter », le grand bandeau d’introduction a été remplacé par un titre de
page accessible et un compteur dans l’en-tête de la file. Le contexte, le brouillon
et ses actions prennent moins de place. Le bouton « Valider la réponse », l’édition,
le refus motivé, la régénération et la confirmation après décision sont conservés.
Les états de validation et de conversation utilisent les couleurs de `:root`.

Contrôle visuel avec les mêmes données fictives avant/après : le début du brouillon
passe d’environ 526 px à 312 px sur un écran de 1440 px de large. Sur le scénario
court des tests, la validation est visible sans défilement sur bureau et sur mobile
(390 × 844). Les longs messages restent naturellement défilants, sans troncature.
L’accueil et la conversation ont été comparés et conservés : aucune donnée statique
de la maquette n’est intégrée à l’application.

## 9. Base de connaissances : documents et contrôle des réponses

La liste et la recherche des documents restent au premier plan. Le modèle, le
seuil et le nombre d’extraits par défaut sont consultables dans les réglages
techniques repliés. Les erreurs de configuration et les documents à actualiser
restent visibles ; l’ajout et l’édition sont indisponibles si le service nécessaire
n’est pas configuré. Les rôles de lecture et les confirmations de suppression
sont conservés.

Le filtre « Documents communs » distingue les documents sans programme de la vue
« Toutes ». Une recherche par titre ou identifiant et une remise à zéro explicite
couvrent le cas où aucun document ne correspond aux critères. Le tableau conserve
son défilement propre sur mobile. Le lien des questions sans source ouvre la file
filtrée `kind=kb_gap`. Dans le test d’une question, changer de question ou de
programme efface les résultats précédents pour éviter de leur attribuer le mauvais
contexte. Aucun chiffre de la maquette n’est ajouté aux données réelles.

## 10. Intégrations : paramètres et état vérifié de la messagerie

Les formulaires présentent les libellés au-dessus des champs. Les serveurs IMAP
et SMTP sont regroupés dans un encart avancé, avec des colonnes régulières pour
l’hôte et le port sur bureau et une seule colonne sur mobile. Les actions sur la
boîte enregistrée restent en tête de carte, y compris sur mobile.

La présence d’identifiants n’est plus présentée comme une connexion vérifiée :
« À tester », « Test réussi » et « Test échoué » correspondent aux résultats
réellement obtenus pendant la consultation. Une erreur de relève signalée par
l’API reste affichée séparément. Après enregistrement des paramètres, le résultat
du test de l’ancienne boîte est effacé.

Les modifications du formulaire sont signalées comme non enregistrées. Changer
un paramètre de connexion ou le mot de passe retire les résultats précédents ;
les opérations de la boîte et du formulaire se verrouillent mutuellement pendant
leur exécution. Les erreurs de chargement proposent une nouvelle tentative. La
confirmation avant un passage pouvant envoyer des emails réels est conservée.
Les vérifications de présentation utilisent une API simulée et ne constituent
pas une recette de connexion à une boîte réelle.

## 11. Placement du simulateur

Le menu principal et l’accueil ne proposent plus de raccourci dédié au simulateur.
Les administrateurs et les conseillers autorisés passent par **Paramètres → Tests
et démonstration** (`/settings/testing`). Les conseillers ne chargent pas les
réglages d’administration. Les observateurs restent exclus des outils de test.
La désactivation par le drapeau existant est conservée et couvre les liens comme
les URL directes. Le lien contextuel dans les réglages de l’agent utilise les
valeurs enregistrées ; les modifications en cours doivent d’abord être sauvegardées.

Le parcours libre et le parcours guidé partagent le même rappel « Environnement
de test — données fictives ». Un indicateur demeure dans l’en-tête pendant le
défilement. Les réglages et le mode de l’agent restent ceux de l’application ;
la création de données fictives exige toujours une action explicite. La route
`/simulator` et les mécanismes métier existants sont conservés.

## 12. Examiner une demande et consulter la fiche prospect

Dans « À traiter », la recommandation, ses sources, la confiance et le risque
précèdent le brouillon et ses boutons de décision. Sur mobile, la lecture et la
décision suivent le même ordre vertical ; le retour explicite à la liste reste
accessible. Les règles de validation, refus et régénération sont conservées.

Le lien « Ouvrir la fiche ↗ » annonce une ouverture dans un nouvel onglet pour
conserver une correction de brouillon en cours dans la demande. La fiche propose
« Revenir à la demande », avec l’identifiant de la tâche et le filtre d’origine
dans l’URL. Ce retour reste disponible après actualisation ; une fiche consultée
depuis la liste habituelle conserve son entrée « Tous les prospects ».
La consultation seule ne demande ni envoi ni traitement par l’agent et ne change
pas les droits de l’observateur.

## 13. Transitions et défilement

Les interactions utilisent des transitions courtes (140 ms), l’apparition des
panneaux un fondu (200 ms), et le menu mobile un coulissement accompagné du voile
(240 ms), à l’ouverture comme à la fermeture. Le contenu de lecture ne se déplace
pas. Le menu du compte apparaît avec un léger décalage de 4 px. La préférence
système de réduction des animations désactive ces effets.

À la souris, les barres natives utilisent une piste transparente et une poignée
fine et arrondie dans Chromium/Safari, plus marquée au survol. Firefox bénéficie
de la présentation fine standard. Les écrans tactiles conservent le comportement
natif ; le mode de contraste forcé rétablit la présentation système.

## 14. Retrouver le résultat d’une décision

La confirmation après validation ou refus nomme le prospect et donne accès à la
décision exacte dans « Traités ». Elle reçoit le focus et revient à l’écran après
l’action, y compris sur mobile. La régénération conserve une confirmation séparée
sans lien vers une décision qui n’existe pas encore.

La fiche traitée distingue la validation de l’envoi : prête à envoyer, en cours,
envoyée, en échec, bloquée ou refusée. Chaque état est expliqué et peut être
actualisé explicitement. La nouvelle tentative reste réservée aux conseillers et
administrateurs, pour un message validé dont l’envoi est bloqué ou en échec. Son
acceptation est signalée sans annoncer un envoi confirmé ; une erreur reste
visible et ne produit aucune confirmation de réussite.

Un lien direct vers une décision absente des dernières 24 heures propose
l’actualisation et les conversations. Une erreur de chargement présente une
nouvelle tentative, sans conclure que la décision a disparu. Les états présentés
proviennent de l’API existante, sans interrogation périodique ni modification du
mécanisme d’envoi.

## 15. Reprendre une conversation transférée

La fiche de transfert regroupe le motif, le résumé, la question en attente et
l’action recommandée. Son bouton « Rédiger une réponse » donne le focus au champ
de rédaction et le ramène à l’écran, même après un long historique, sans ajouter
ni envoyer de texte. Il n’est pas proposé à l’observateur, au prospect désinscrit
ou dans une conversation clôturée.

L’envoi de la réponse reste l’action principale. La prise ou restitution de la
main, la relance de l’agent et la clôture sont regroupées dans « Gestion de la
conversation ». La confirmation de clôture est conservée. Chaque opération a
son retour explicite ; la confirmation d’enregistrement d’une réponse ne prétend
pas confirmer sa livraison. En cas d’échec, le texte reste dans le champ.

Le chargement du consentement et ses erreurs deviennent visibles avec une
nouvelle tentative. La réponse reste désactivée tant que les données nécessaires
ne sont pas disponibles. Les rôles et les mécanismes d’envoi existants restent
inchangés.

Le résumé de la conversation sélectionnée est aussi chargé indépendamment de la
liste filtrée. Après restitution de la main à l’agent, la conversation peut quitter
« En attente » sans faire disparaître sa fiche ni la confirmation de l’action.

## 16. Réponses en cours et compteurs cohérents

Les réponses non envoyées sont conservées en mémoire par conversation pendant la
navigation dans l’application. Changer de conversation ou consulter une autre
page ne supprime plus la saisie. L’enregistrement réussi efface uniquement la
réponse concernée ; un échec conserve le texte. Un bouton permet de l’effacer avec
confirmation. Le navigateur est averti des saisies en cours avant actualisation
ou fermeture, et une déconnexion demande confirmation avant leur suppression.

Ces textes ne sont stockés ni sur le serveur ni dans le stockage persistant du
navigateur. Ils ne survivent pas à une actualisation confirmée ou à la fin de la
session. Ils sont isolés par utilisateur connecté et ne sont pas restaurés après
reconnexion.

Après une décision dans « À traiter » ou une action sur une conversation, les
compteurs du menu et de l’en-tête sont relus depuis l’API. Les vues de la file et
les compteurs de l’accueil se rechargent aussi lorsqu’ils sont montés. Un échec
d’opération ne déclenche pas de décrément optimiste. Une ancienne réponse réseau
ne peut pas écraser une valeur plus récente dans l’en-tête.

## 17. Lire et répondre sur mobile

Dans « À traiter », la demande précède une recommandation compacte puis la
réponse proposée. L’action recommandée, sa justification, le risque et l’absence
éventuelle de sources restent visibles. « Sources, confiance et contexte »
regroupe les éléments détaillés et les indicateurs commerciaux ; ce volet se
manipule au clavier comme au toucher. La priorité de traitement reste dans
l’en-tête et se distingue du score commercial.

Dans Conversations, l’en-tête privilégie l’identité, le statut et le canal. Le
transfert présente la question à reprendre, l’action recommandée et l’accès à
la rédaction. Sans question enregistrée, son résumé reste visible. Le résumé
complémentaire, le responsable, la campagne, les scores et les règles d’envoi
restent accessibles dans « Contexte et règles d’envoi ».

Une désinscription apparaît avant le transfert et le fil ; les erreurs de
chargement et les brouillons à valider restent hors des volets repliables. Les
contrôles de consentement, les droits et les actions d’envoi ne changent pas.

## 18. Retrouver ses résultats après une fiche

Les filtres des prospects, la recherche, la vue Pipeline ou Table et la page
courante sont portés par l’adresse de la liste. Une actualisation, un lien
partagé ou la navigation précédente/suivante du navigateur restaure ces choix.
La saisie d’une recherche remplace l’entrée d’historique courante pour éviter
une étape de retour par caractère. Modifier un filtre ou changer de vue remet
la pagination au début ; réinitialiser les filtres conserve la vue choisie.

Les liens des cartes et du tableau transmettent ce contexte à la fiche. Son
lien « Retour aux résultats » retrouve la liste correspondante, même après
actualisation de la fiche. Une fiche ouverte directement garde « Tous les
prospects » ; le retour vers une demande de la file « À traiter » est conservé.
Les destinations de retour sont limitées à la liste des prospects et les
paramètres non reconnus sont ignorés.

L’export utilise les mêmes filtres que les résultats restaurés. La recherche de
l’en-tête annonce désormais le nom ou l’email du prospect et actualise aussi une
liste de prospects déjà ouverte.

## 20. Paramètres : une catégorie à la fois

Les réglages de l'agent ne forment plus un long formulaire : une **navigation latérale** (sticky sur bureau,
bandeau défilant sur mobile) propose quatre catégories (Intelligence artificielle, Agent et relances, Emails,
Rendez-vous), chacune avec une ligne d'aide. Seule la catégorie choisie est affichée ; elle est dans l'URL
(`/settings?section=ia|agent|emails|rdv`, valeur inconnue : la première) et l'élément courant porte
`aria-current="page"`.

Les quatre sections restent dans la page (attribut `hidden`) : le formulaire est **un seul état**, une saisie
faite dans une catégorie n'est pas perdue en passant à une autre, et la barre « Enregistrer les paramètres »,
avec son indicateur « Modifications non enregistrées », reste commune. Le bandeau « Tests et démonstration »
et le contrôle d'accès des conseillers sont inchangés. Une règle globale `[hidden] { display: none }` garantit
que l'attribut l'emporte sur les `display: flex` des cartes (elle corrige aussi l'onglet inactif de la
messagerie, §19).
## 19. Intégrations : catalogue et panneau de configuration

La page **Intégrations** n'empile plus les formulaires : elle présente un **catalogue de cartes** groupées par
famille (canaux de messagerie, rendez-vous, sources de prospects). Chaque carte porte un pictogramme générique
(pas de logo de marque), le nom, une description, une **pastille d'état** (Configurée, À configurer, À
connecter, Erreur de relève, Démonstration, Non branché, Bientôt) et une ligne d'information (dernière
relève, dernier envoi d'un jeton…). Toute la carte est cliquable ; le bouton annonce « Configurer » ou
« Gérer » selon l'état, « En savoir plus » pour un canal pas encore branché, « Ouvrir » pour l'import CSV, qui
garde sa propre page. Une recherche et un filtre (Tous, Configurés, À configurer, Bientôt) réduisent la liste.

Le réglage s'ouvre dans un **panneau latéral** (`components/Drawer.tsx`) : `role="dialog"` modal, le focus y
entre, reste dans le panneau et revient à la carte à la fermeture ; Échap, la croix et le clic sur le voile
ferment ; le défilement de la page est bloqué. Le panneau est **adressable** (`/integrations?c=email`,
`calendar`, `zoom`, `leads`, `meta`, `linkedin`), ce qui permet un lien direct et un retour du navigateur
cohérent. À la fermeture, l'état des cartes est relu.

La messagerie s'ouvre sur **Vue d'ensemble** (état, actions sur la boîte enregistrée, répartition des
messages) ou, si elle n'est pas configurée, sur **Configuration** ; les deux onglets restent dans le DOM, de
sorte qu'une saisie ou un test en cours n'est pas perdu en changeant d'onglet, et le verrouillage pendant une
opération couvre les deux. Agenda, Zoom et jetons de service réutilisent leurs formulaires (`embedded`) sans
leur en-tête, déjà porté par le panneau. Les couleurs d'état viennent des variables de `:root` (`err`
ajouté pour l'erreur de relève). L'état d'une carte décrit la configuration, pas une connexion vérifiée : seul
un test dans le panneau le confirme.

## 21. Accueil : alignement et lisibilité des dates

Sur l'accueil, les trois colonnes partent du même alignement (les cartes enfants directes de la grille
n'ont plus la marge par défaut des cartes) et « Activité de l'agent » s'affiche en grille de deux colonnes au
lieu d'une pile de chiffres : le conflit venait d'un nom de classe partagé avec le composant `Stats` des
écrans d'import et d'intégrations, l'accueil utilise désormais `today-stats`.

Les dates et temps relatifs destinés à la lecture (« il y a 2 h », « 27/10/2026 09:00 ») utilisent la
classe `time` : police du texte, chiffres de largeur fixe, couleur atténuée. La police mono reste réservée
aux identifiants, scores et valeurs chiffrées (`mono`).

## 22. États de chargement : squelettes

Le texte « Chargement… » est remplacé par une **silhouette du contenu à venir** (`Skeleton` dans
`components/ui.tsx`) : lignes de texte par défaut, lignes de liste avec pastille pour les listes (prospects,
conversations, campagnes, équipe, rendez-vous, files d'attente) et cartes pour le catalogue des intégrations.
`Loading` accepte une propriété `shape` (`lines`, `rows`, `cards`) ; les replis `Suspense` des pages
utilisent les mêmes lignes. La région reste annoncée (`role="status"`, `aria-busy`, texte « Chargement… »
réservé aux lecteurs d'écran). Le balayage lumineux s'arrête avec `prefers-reduced-motion`, ce qui laisse
des blocs gris fixes.

## 23. Accessibilité : audit automatisé

Les tests navigateur passent désormais l'écran affiché à **axe-core** (`@axe-core/playwright`,
dépendance de test uniquement) selon les règles WCAG 2 A et AA, avec le mouvement réduit pour ne pas fausser
les contrastes. Le test échoue sur toute violation **grave ou critique**. Écrans couverts : connexion
(bureau et mobile), accueil, À traiter, prospects, conversations, campagnes, rendez-vous, base de
connaissances, intégrations (catalogue et panneau de la messagerie), paramètres (dont l'onglet Emails),
équipe, import CSV et Mon compte. Au premier passage, aucune violation n'a été relevée.

Limites : un audit automatique ne détecte qu'une partie des problèmes (en général moins de la moitié) ; il ne
remplace ni la navigation au clavier ni un essai avec un lecteur d'écran. L'aperçu d'email des paramètres
(iframe isolée) est exclu de l'audit : le contenu des emails relève de `services/email_format.py`.
Pour ajouter un écran : appeler `auditA11y(page, "nom")` (`tests/a11y.ts`) à la fin d'un test qui l'affiche
dans son état normal.
