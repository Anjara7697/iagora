# Interface : HeroUI

La console utilise **HeroUI v3** (`@heroui/react`, `@heroui/styles`) avec Tailwind CSS 4. Les maquettes
d'origine ne sont plus une référence : l'apparence se règle dans le thème, pas écran par écran.

## Thème

Tout est dans `frontend/src/app/heroui.css` : couches Tailwind et HeroUI, polices auto-hébergées
(Instrument Sans, IBM Plex Mono) et jetons du thème clair (`--accent`, `--surface`, `--success`, etc.).

- **Rayon « S »** : `--radius: 0.25rem`, dont dérive l'échelle. Le thème met au rayon `lg` les boutons, pastilles
  de filtre, cartes et alertes (HeroUI : `3xl`) ainsi que les champs (`--field-radius`) : ne pas écrire `rounded-lg`
  sur ces composants. Une classe utilitaire (`rounded-full`…) reste prioritaire. Les pastilles de statut (`Tag`)
  et les fenêtres de confirmation gardent leur rayon HeroUI. Ne pas fixer de rayon en pixels.
  Échelle, avec ce rayon de base : `rounded-sm` 2 px, `rounded-lg` 4 px, `rounded-full` ; `xl`, `2xl` et `md` ne
  s'emploient plus.
- **Texte** : une taille par rôle, déclarée dans `heroui.css` (`@utility`, préfixe `type-` : un nom en `text-` serait
  retiré par la fusion de classes de HeroUI dès qu'une couleur de texte le suit) : `type-caption` (12/16), `type-body-sm`
  (13/20), `type-body` (14/20), `type-title-sm` (16/24), `type-title` (20/28), `type-display` (28/34). Un autre
  interligne s'écrit à côté (`type-caption leading-4.5`), jamais accolé (`type-caption/[18px]` n'existe pas). Pas de
  taille en pixels ; seule exception, l'accroche du panneau de marque de la connexion (`text-5xl`). Un test unitaire
  (`tests-unit/styles.test.ts`) refuse les tailles en pixels, les interlignes accolés et les rayons hors échelle.
- **Ombres** : seulement pour ce qui flotte (menus, panneaux, toasts, dialogues : `--overlay-shadow`). Ce qui est posé
  sur la page (cartes, indicateur d'onglet) a un filet de 1 px (`--surface-shadow`) ; les alertes n'ont ni l'un ni
  l'autre.
- **Thème sombre** : jetons IAGORA sous `[data-theme="dark"]` ; couleurs pleines vives avec texte foncé dessus,
  pour rester lisibles en fond de bouton comme en texte (contraste AA vérifié par axe).
- **Police mono** réservée au code, aux identifiants et aux valeurs techniques. Dates, compteurs et
  sur-titres sont en police sans-serif avec `tabular-nums`.
- **Champs** (texte, zone de texte, listes, recherche, dates) : une seule apparence, réglée par les jetons `--field-*`
  de `heroui.css` (fond de surface, bordure de 1 px plus marquée au survol, couleur d'accent au focus, sans ombre).
  La bordure reste discrète (décidé avec le responsable du projet le 16/11/2026) : elle n'atteint pas le contraste
  de 3:1 de WCAG 1.4.11 ; le champ se repère à son libellé et à son fond, et le focus prend la couleur d'accent. Ne pas poser de `variant` sur un champ. Un nombre se saisit dans
  `NumberInput` : jamais `type="number"` avec `Number(e.target.value)`, qui transforme un champ vidé en 0 sans le
  dire (FORM-01). Interrupteurs et cases : apparence HeroUI par défaut.
- **Surcouches** : elles acceptent toutes les propriétés du composant HeroUI (`variant`, `size`, `color`…) et
  n'ajoutent que des raccourcis ; ne pas y poser de styles qui changent l'apparence du composant.

## Couche design system (`frontend/src/components/ds/`)

Les écrans importent ces composants, qui enveloppent HeroUI, plutôt que des éléments HTML bruts.

| Fichier | Contenu |
|---|---|
| `controls.tsx` | `Btn`, `LinkButton`, `RowButton`, `Segmented`, `FilterChip`, `FilterChipGroup`, `Field`, `TextInput`, `TextBox`, `SelectInput` (liste avec libellé visible), `SelectBox` (liste à interface de `<select>`), `FileInput`, `Check`, `CheckCardGroup`, `Tag`, `Notice`, `ErrorText` (`Alert`), `BackLink` (seul lien de retour de la console), `TAB_RADIUS` |
| `ConfirmDialog.tsx` | `ConfirmDialog` : `AlertDialog` HeroUI, avec bouton déclencheur ou piloté par `isOpen` |
| `useDiscardGuard.tsx` | « Abandonner les modifications ? » avant de quitter une saisie, et avertissement à la fermeture de l'onglet |
| `motion.tsx` | `reveal()` (fondu d'entrée), `CountUp`, `useReducedMotion` |
| `card.tsx` | `Box` : `Card` HeroUI rendue dans l'élément voulu (`section`, `aside`, `article`, `form`…) |
| `collapse.tsx` | `Collapse` : zone repliable sur le `Disclosure` HeroUI |
| `table.tsx` | `DataTable` au-dessus du `Table` HeroUI |
| `layout.tsx` | `Screen`, `PageHeader` (titre, phrase facultative, actions ; sans sur-titre), `Panel`, `KpiCard` / `KpiStrip`, `BarList` (`Meter`), `EmptyPanel`, `ErrorState` (`Alert` danger + « Réessayer ») |
| `settings.tsx` | `SettingsCard`, `InfoRow`, `Toggle`, `Stats`, `ActionsBar` |
| `badges.tsx` | `StageBadge`, `ScoreBadge`, `HeatMeter`, `LevelBadge`, `DemoChip` |

Le panneau latéral est `components/ds/Drawer.tsx`, sur le `Drawer` HeroUI (focus, inertie de la page, Échap et voile gérés par React Aria) ; l'état d'une page dans l'adresse passe par `lib/url.ts`
(`replaceUrl`) et un module par parcours (`lib/campaignNav.ts`, `lib/knowledgeNav.ts`).

Éléments HTML natifs conservés : listes de définitions `dl`, listes `ul`/`li` sémantiques,
onglets de `EmailConnector`, `input type="color"`, voile du menu mobile.

## Règles des parcours

Établies sur les parcours Campagnes, Base de connaissances, barre et menu, À traiter, Conversations, Prospects (liste et fiche), Rendez-vous, Aujourd'hui, à appliquer à chaque écran refait. Un écart à une
règle se décide avec le responsable du projet, puis s'écrit ici.

**Structure**

1. **Fiche et création** : page dédiée quand l'élément a plusieurs sections (onglets) ou que la création compte
   plusieurs étapes ; sinon, panneau latéral. Modifier un élément se fait toujours dans un panneau.
2. **Panneau latéral** : icône du module (la même que dans le menu), sur-titre (« Campagne », « Document »,
   « Modification »), puis titre.
3. **Onglets** : sections d'une fiche (prospect, campagne, base de connaissances) en `Tabs` HeroUI soulignés
   (`variant="secondary" align="start"`), chaque onglet à la largeur de son texte ; l'onglet ouvert dans l'adresse
   (`?tab=…`). Un choix exclusif court (Pipeline / Table) reste en segments (`Segmented`, `TAB_RADIUS`).
   Un onglet ou un segment tient sur une ligne ; sous 640 px, les onglets d'une fiche passent à la ligne au lieu
   de défiler. Toute liste d'onglets passe par `TabListContainer` (`ds/controls.tsx`) plutôt que
   `Tabs.ListContainer`, pour des flèches de défilement nommées en français.
4. **Tableaux** : le `Table` HeroUI (via `DataTable`) est posé directement sur la page, sans carte autour.
   Toute la ligne ouvre l'élément (clic et Entrée). Sous 640 px, le tableau devient une liste de lignes à deux
   niveaux (`CompactList`, `CompactRow` de `ds/table.tsx`) : nom et état sur la première ligne, détails en dessous,
   toute la ligne est un lien nommé par le nom seul, ou un bouton quand elle ouvre un panneau (Équipe, Base de
   connaissances) ; jamais de défilement horizontal pour lire l'état. Une vue en
   colonnes (pipeline) n'est la vue par défaut qu'à partir de 1024 px ; un choix explicite, gardé dans l'adresse,
   reste prioritaire.
5. **Barre au-dessus d'un tableau** (`ListToolbar`, `FiltersButton`, `countLabel` de `ds/toolbar.tsx`) :
   recherche et filtres à gauche, compteur à droite (« N éléments », ou « N sur M » quand un filtre est actif ; le
   total M est lu une fois, pas à chaque filtre). Quand les filtres sont nombreux (Prospects), seuls la recherche et les
   pastilles de périmètre restent dans la barre ; les autres passent dans un panneau latéral ouvert par
   « Filtres · N », qui s'applique tout de suite, et chaque filtre actif s'affiche en puce retirable sous la barre,
   avec « Réinitialiser » (`ActiveFilters`). Quand ils sont peu nombreux (Conversations : responsable et canal),
   « Filtres · N » ouvre une fenêtre ancrée (`Popover`) au lieu du panneau latéral.
6. **Adresse** : onglet, filtres, page et élément ouvert sont dans l'URL, mise à jour sans entrée d'historique
   (`replaceUrl`). Une adresse de retour est reconstruite à partir des valeurs connues, jamais suivie telle quelle.

**Apparence**

7. **Arrondis** : rayon `lg` fourni par le thème (voir « Thème ») ; à écrire soi-même, seulement `rounded-lg`,
   `rounded-sm` ou `rounded-full`. Seule exception, décidée pour Conversations : les
   bulles du fil (`ConversationView`) gardent un arrondi de messagerie, plus grand, au coin resserré du côté de
   l'auteur.
8. **Champs** : la même apparence partout (sur la page, dans une carte, dans un panneau latéral) : fond de
   surface et bordure, donnée par le thème ; aucune `variant` à choisir selon le fond.
9. **Animations** : à l'entrée d'un écran, un fondu de 150 ms (`reveal`), le même pour tous les blocs, sans
   cascade ni glissement. **Retours visuels** (D-55), chacun pour dire quelque chose, jamais pour décorer, une seconde au
   plus (en boucle seulement tant que l'attente dure) : indicateur dans le bouton d'une action en cours (`Btn`
   `pending` : `Spinner` décoratif, bouton inactif, libellé gardé) ; trois points « l'agent écrit » (`TypingDots`, `.typing-dots`)
   tant que l'agent travaille ; surlignage bref de ce qui vient d'arriver ou de changer (`.flash-new` : une ligne de
   liste, une nouvelle version de brouillon, un envoi devenu « Envoyée ») ; coche de réussite (`.pop-in`). Tout est
   désactivé quand l'utilisateur demande moins de mouvement (`heroui.css`). **Défilement** : toute zone qui défile dans l'écran
   passe par `ScrollShadow` HeroUI (`SCROLL_SHADOW_SIZE`), qui fond le contenu en haut et en bas tant qu'il en reste :
   écran (`Screen scroll`), tableaux, menu latéral, résultats de recherche, listes des colonnes (`ListScroll`).
10. **Couleurs métier** conservées : palette du projet, puces « agent » et « très chaud », niveaux `level-*`.
    **Pastilles** en quatre familles (`ds/badges.tsx`, `Tag`) : *statut* d'un objet (douce, une couleur sémantique,
    `Tag`) ; *étape* d'un parcours (douce, couleur de l'agent quand il mène l'échange, orange quand une relance est due,
    neutre sinon : `StageBadge`) ; *mesure* (score, niveau : texte et jauge sans fond, `ScoreBadge`, `LevelBadge` ;
    « Très chaud » reste la seule pastille pleine) ; *marque* (« Fictif » : contour, `DemoChip`). Un chiffre clé garde
    la couleur du texte ; son appréciation (« Bon », « À lancer »…) est une pastille de statut visible à côté.

**Retours et états**

11. **Succès** : toute écriture réussie (créer, enregistrer, activer, retirer, supprimer…) est confirmée par
    un Toast HeroUI court. **Événement venu du serveur** (seul cas d'un Toast sans action de l'utilisateur) :
    l'arrivée d'éléments dans « À traiter » (`lib/useNewWorkToast.ts`), un seul Toast par relecture qui dit combien,
    avec « Ouvrir À traiter » ; rien au premier chargement ni quand le nombre baisse. Un autre événement de ce genre
    se décide avec le responsable du projet (D-54).
12. **Erreurs** : une seule apparence, l'`Alert` HeroUI danger (`ErrorState` pour un chargement, avec
    « Réessayer » ; `ErrorText` pour une action). Le message dit ce qui a échoué avant le détail du serveur.
    Une valeur à corriger s'affiche sous son champ (`Field` avec `error` : message relié par `aria-describedby`,
    champ en `aria-invalid`, FORM-01), jamais dans un message commun en bas du formulaire.
13. **États durables** (service non configuré, éléments à recalculer…) : `Alert` HeroUI annoncée poliment
    (`role="status"`), avec l'action qui résout.
14. **Confirmations** : `ConfirmDialog` avant une action destructive ou à conséquence, qui en dit l'effet ;
    `useDiscardGuard` avant d'abandonner une saisie. Une action impossible est désactivée avec sa raison
    (infobulle), plutôt que refusée après le clic.
15. **États vides, chargement** : `EmptyPanel` avec l'action suivante (et « Afficher tout » quand un filtre
    est actif) ; `Skeleton` ou chargement du tableau, jamais de « … ».

**Barre et menu** (`components/shell/`, dont `AppShell.tsx`)

Session : `lib/session/` (`SessionProvider`, `useCurrentUser`). Après la connexion, l'arrivée se fait sur Aujourd'hui ;
une session expirée renvoie à `/login?next=…`, qui ramène à la page en cours (adresse vérifiée par `returnPath` :
un écran connu de la console, jamais une adresse externe).

16. **Barre du haut** : à gauche, la recherche unique (la palette `CommandPalette`, Ctrl K / ⌘ K : prospects,
    pages, actions) ; à droite, « N à traiter » et le menu du compte. Pas de second champ de recherche dans un écran
    pour les mêmes données. **Bulle de l'agent** (`shell/AgentBubble.tsx`, D-55) : en bas à gauche de la zone de
    l'écran (les Toasts restent en bas à droite), sur toutes les pages, seulement quand l'agent agit. Fermée, elle dit
    ce qu'il fait avec les trois points (« L’agent rédige… », « L’agent travaille · 2 »), puis « Terminé » quelques
    secondes ; ouverte (`Popover`), chaque conversation traitée avec son étape et un lien, puis « Tout voir sur la page
    Agent ». Une fin de traitement est annoncée poliment. Elle montre aussi les **tâches de fond** (D-56) :
    « Envoi de N messages… » et « Relance de N prospects… » la rendent visible, comme un échec du dernier passage
    sur la boîte email (en orange) ; ouverte, une section « Tâches de fond » donne la relève (en cours, ou « Boîte
    relevée il y a… · prochaine relève dans… »), les messages validés en attente ou en cours d'envoi et les relances
    en cours, du périmètre du conseiller. Nombres seulement ; le détail d'un échec reste dans Intégrations (lien
    pour l'administrateur).
17. **Menu du compte** (`shell/AccountMenu.tsx`, `Popover` HeroUI car il contient des contrôles) : identité,
    Mon compte, état et contrôle de l'agent (arrêt d'urgence ou reprise après confirmation ; un point de
    couleur sur l'avatar rappelle l'état), thème clair / sombre / système (`ToggleButtonGroup`, choix gardé
    dans le navigateur, appliqué avant l'affichage par `lib/theme.ts`), Déconnexion.
18. **Menu** : intitulés en français identiques aux titres des pages (`shell/navigation.ts`). Six groupes, du
    quotidien au réglage (D-62) : **Travail** (Aujourd’hui, À traiter, Conversations, Rendez-vous), **Prospection**
    (Prospects, Campagnes), **Agent** (Agent, Base de connaissances), **Pilotage** (Tableau de bord, Analyses),
    **Administration** (Équipe, Intégrations, Paramètres ; « Réglages » hors administrateur), puis **Outils de test**,
    à part pour ne pas les confondre avec le travail réel. Un groupe sans entrée pour ce rôle n'apparaît pas. Chaque
    écran a son entrée, que le menu surligne quand on y est ; le Simulateur a la sienne, visible seulement s'il est
    activé et permis au rôle (`canUseSimulator`, NAV-02) ; l'Évaluation la suit, pour les administrateurs seulement,
    avec le même interrupteur (`canUseEvaluation`, D-35). Sur bureau, menu
    réductible à ses icônes, intitulé en `Tooltip` et nom accessible conservé, choix mémorisé dans le
    navigateur. Sur mobile et tablette, `Drawer` HeroUI (focus gardé, Échap, bouton Fermer).
19. **Rien de natif** : pas de `window.confirm` ni d'`alert` ; une confirmation passe par `ConfirmDialog`.

**File de travail** (`app/todo`, `components/todo/` ; `app/conversations`, `components/conversations/`)

20. **Maître-détail** (écart à la règle 4, décidé pour « À traiter », repris pour Conversations) : quand on traite des éléments l'un après
    l'autre, la file reste à gauche et le détail s'ouvre à droite, au lieu d'un tableau et d'un panneau. La file
    est posée sur la page : titre et compteur à droite, onglets, filtres (`FilterChipGroup`), liste sur sa
    surface, `TablePagination`. Sur bureau, la colonne est collante (`calc(100dvh - 9rem)`) et seule la liste
    défile, dans `ListScroll` : titre, filtres et pagination restent visibles. Sur mobile, la file ou le détail,
    avec « ← Liste des éléments ». Dans le détail, quand l'élément a un panneau de décision (brouillon, candidature,
    opposition, inscription), la décision suit directement la demande ; la recommandation, les sources et le contexte
    viennent ensuite, ou dans une colonne à droite à partir de 1536 px. Sans panneau de décision, la recommandation
    reste le contenu principal.
21. **Enchaînement** : une saisie en cours dans le détail est protégée (`useDiscardGuard`) pour tout changement
    d'élément, de filtre, d'onglet ou de page. Après une décision : Toast avec « Voir la décision », puis
    l'élément suivant s'ouvre et son titre reçoit le focus. Les actions suivent le contenu qu'elles
    concernent, jamais une barre collante qui le masque. **Clavier** (« À traiter ») : `J` et `K` ouvrent
    l'élément suivant ou précédent, `M` modifie le brouillon, `⌘ Entrée` (Ctrl Entrée) le valide. Les
    raccourcis sont déclarés avec `useShortcuts` (`lib/useShortcuts.ts`, touches dans `TODO_KEYS`) : ils ne se
    déclenchent pas dans un champ de saisie ni quand une fenêtre est ouverte, ils sont listés dans la palette
    (« Sur cette page ») et affichés dans l'infobulle du bouton (`ShortcutTooltip`), qui les annonce avec
    `keyShortcuts` (`aria-keyshortcuts`). Valider demande une touche de commande : une lettre seule ne doit pas
    pouvoir envoyer un message.
22. **Actions sur l'état** (Conversations) : dans l'en-tête du détail, à côté du statut, l'action principale
    selon l'état et les autres dans un menu « … » (`Dropdown` HeroUI). Celles qui ont un effet (rendre la main à
    l'agent, le relancer, clôturer) passent par `ConfirmDialog`. Un brouillon de l'agent se décide sur place avec
    le panneau d'« À traiter » (`components/todo/DraftPanel.tsx`), mêmes confirmations.

**Fiche prospect** (`app/prospects/[id]`, `components/prospect/`)

23. **En-tête et onglets** : l'en-tête (identité, consentement, étape, score) porte les actions, puis quatre onglets
    dans l'adresse : Vue d'ensemble (recommandation, profil, identité), Conversation (fil en lecture, fiche de
    transfert, historique des échanges), Parcours (un bloc par campagne et source), Décisions de l'agent. Les
    paramètres de retour (`from`, `task`, `kind`) sont conservés quand on change d'onglet.
24. **Actions** (comme la règle 22) : action principale selon l'état (« Voir dans la file » si un brouillon attend,
    sinon « Lancer l'agent », après `ConfirmDialog`), « Ouvrir dans Conversations », puis « Autres actions » :
    désinscription (`ConfirmDialog`), consentement (panneau avec la source), effacement RGPD (panneau,
    administrateur). Un observateur ne voit ni le lancement ni ce menu ; un lancement impossible reste visible,
    désactivé, avec sa raison en infobulle.
25. **Panneaux** : modifier l'affectation ou l'étape d'un parcours et attribuer une campagne s'ouvrent dans un
    panneau latéral ; la fiche reste affichée pendant le rechargement qui suit une écriture.
**Rendez-vous et Aujourd'hui** (`app/appointments`, `app/page.tsx`, `components/appointments/`)

26. **Agenda par jour** (écart à la règle 4, décidé pour Rendez-vous) : les rendez-vous restent une liste groupée
    par jour, lue comme un agenda, plutôt qu'un tableau. Toute la ligne ouvre la fiche du prospect (clic ; au
    clavier, le nom du prospect est le lien). Barre : période, conseiller, statut et prospects fictifs à gauche,
    « Réinitialiser » quand un filtre est actif, compteur « N rendez-vous » (ou « N sur M ») à droite ;
    pagination `TablePagination`. Actions du suivi (`appointments/AppointmentActions.tsx`, D-60) à droite de la
    ligne, sous le lien de visio : **Déplacer** (D-61, `ConfirmDialog` avec les créneaux libres lus à l'ouverture
    dans un `SelectBox`, une note facultative, et un message clair si l'agenda est injoignable ou sans créneau) et
    **Annuler** pour un rendez-vous à venir (`ConfirmDialog` avec motif obligatoire, qui dit l'effet), **Réalisé** et **Absent** une fois commencé (« Absent » en `ConfirmDialog`, avec « Écrire au
    prospect » coché par défaut). Agir dans ces boutons ou leurs fenêtres n'ouvre pas la fiche. Un observateur ne
    voit aucune action ; le motif et son auteur s'affichent sous le statut. Les mêmes boutons clôturent un
    rendez-vous terminé dans « À traiter ».
27. **Aujourd'hui** (page d'orientation) : la date sous la salutation ; la prochaine action dans une carte,
    avec la répartition de la file en une ligne de liens vers la file filtrée (le nombre total n'est que dans la
    barre du haut) ; puis, en sections sans carte (`Section`), « Prochains rendez-vous » (les siens pour un
    conseiller, tous sinon, cinq au plus) et « Prospects à fort signal » côte à côte, l'activité de l'agent en une
    ligne de chiffres avec « aucun envoi sans validation », les relances repliées (`Collapse`) et un lien vers le
    tableau de bord, qui garde l'entonnoir (règle 28). En mobile, un rendez-vous met l'heure et le nom sur une
    ligne, le statut et la visio dessous : rien n'est tronqué. Statut et lien de visio partagés avec Rendez-vous
    (`components/appointments/shared.tsx`). Pendant le chargement, rien ou un `Skeleton`, jamais « … ».

**Tableau de bord** (`app/dashboard`)

28. **Pilotage** : période (7, 30, 90 jours) dans l'adresse (`?days=`), chiffres clés en `KpiStrip`, puis
    entonnoir (avec la part de l'étape précédente), répartition par programme et par source en `BarList`. Les
    étapes sont comptées atteintes, ce que l'écran dit en clair. Incident de réception en `Alert` danger avec
    « Diagnostiquer ». Aucun chiffre n'est estimé : ce que l'API ne mesure pas n'est pas affiché.

29. **Analyses** (`app/analytics`) : même période que le tableau de bord ; quatre indicateurs en `KpiStrip`, dont
    « Escalades utiles » en `pending` (« Pas encore mesuré ») ; devenir des brouillons et conversion en `BarList`,
    motifs de refus en liste. Une mesure sans donnée affiche « — » et sa précision dit pourquoi. Pour
    l'administrateur, une section « Consommation du modèle » (D-58, `analytics/LlmUsage.tsx`) : coût estimé, coût
    moyen par réponse, jetons et appels en `KpiStrip`, détail par modèle et jetons par jour ; un modèle sans prix
    affiche « prix non renseigné » et le total « — », jamais un montant estimé autrement.
30. **Agent** (`app/agent`) : état et action d'arrêt ou de reprise (`ConfirmDialog`, mêmes textes que le menu
    du compte), modes en lecture (Automatique sans bouton), règles de l'agent et réglages clés en lecture avec
    un lien vers Paramètres, activité sur 7 jours ; état des intégrations pour l'administrateur seulement
    (masqué, pas en erreur, pour les autres rôles), comme le **coût du modèle sur 30 jours** (D-58), avec un lien
    vers le détail dans Analyses.

**Administration** (`app/settings`)

31. **Paramètres** (écarts aux règles 3 et 21, décidés pour cet écran) : les catégories sont un menu vertical avec
    une aide sous chaque intitulé (une liste sur mobile) ; « Réponses et relances », « Alertes » et « Seuils et
    garde-fous » sont trois catégories distinctes (D-64), la catégorie ouverte dans l'adresse (`?section=`) ; une
    seule barre « Enregistrer les paramètres », commune aux catégories, posée dans le flux sous la catégorie
    ouverte : elle ne recouvre ni un champ, ni une note, ni la notification (UX-15, A11Y-04). Les nombres se
    saisissent dans `NumberInput` (bornes du serveur) : une valeur vide ou hors bornes est signalée sous son
    champ ; « Enregistrer » est alors refusé, avec le nom du champ et sa catégorie, qui s'ouvre, le focus sur le
    champ. La couleur des emails se choisit avec le `ColorPicker` HeroUI (`ColorChoice`).
    « Revenir aux valeurs du serveur » passe par `ConfirmDialog` ; succès en Toast, échec en `ErrorText`.
    Le bandeau des emails (`components/settings/EmailBanner.tsx`) s'enregistre dès le choix de l'image, à part de
    la barre : une image refusée est dite en `ErrorText` relié au champ, sans `aria-invalid` (qui bloquerait
    « Enregistrer les paramètres ») ; son retrait passe par `ConfirmDialog`, puis un Toast. L'image est lue par
    `apiBlob` (`lib/api`) : un échec de lecture est dit, sans être confondu avec l'absence de bandeau. La catégorie **Coût du modèle** (D-58, `settings/LlmPrices.tsx`) s'enregistre à part,
    comme les consignes maison : un prix par million de jetons (entrée, sortie) par modèle, les modèles utilisés sur
    90 jours proposés d'office ; hors `data-section`, un prix à corriger ne bloque pas la barre commune.

32. **Équipe** (`app/team`, `components/team/`) : tableau des membres (recherche et rôle dans l'adresse, compteur
    « N membres · N actifs ») ; « Ajouter un membre » et la fiche d'un membre s'ouvrent dans un panneau latéral
    (`?member=`). Réinitialiser le mot de passe, désactiver et réactiver passent par `ConfirmDialog` ; sur son propre
    compte, ces actions et le rôle restent visibles, désactivés avec leur raison. Le mot de passe temporaire
    s'affiche une seule fois, dans le panneau ouvert, puis sur la page jusqu'à « J'ai transmis le mot de passe ».
33. **Intégrations** (`app/integrations`, écarts aux règles 2 et 4 décidés pour cet écran) : les connecteurs restent
    un catalogue de cartes regroupées par catégorie (pas un tableau), et leur panneau porte l'icône du connecteur,
    pas celle du module. Recherche (`?q=`), filtre (`?f=`), connecteur ouvert (`?c=`) et onglet de la messagerie
    (`?tab=`) sont dans l'adresse ; compteur « N connecteurs » à droite. Une saisie non enregistrée dans un
    panneau est protégée à sa fermeture ; passage d'envoi réel, oubli de la boîte et révocation d'un jeton passent
    par `ConfirmDialog`. Chaque panneau : `SettingsLoading` au chargement, succès en Toast, échec en `ErrorText`
    (message construit avec `failure()` de `lib/api`).
34. **Simulateur** (`app/simulator`, `components/simulator/GuidedSimulation.tsx`) : entrée propre dans le menu (règle 18) ; trois colonnes (prospect fictif, conversation,
    décision de l'agent), propres à cet outil de test ; parcours guidé dans l'adresse (`?mode=guide`). Mode assisté
    et arrêt d'urgence en `Alert` (l'arrêt avec « Ouvrir la page Agent ») ; suppression des données fictives par
    `ConfirmDialog` ; création, décisions et suppression confirmées par Toast ; un message préparé et non envoyé est
    protégé (`useDiscardGuard`). Pendant que l'agent rédige, une bulle « L’agent écrit » avec les trois points et
    l'étape en cours apparaît dans le fil, côté agent (`agent/AgentTyping.tsx`, D-57), dans les deux vues.
    **Évaluation** (`app/evaluation`, `components/evaluation/`), l'autre outil de test : onglets dans l'adresse,
    historique en `DataTable` avec `ListToolbar` (lignes à deux niveaux en mobile), onglet « Cas de test » (D-65,
    D-66, `evaluation/CaseLibrary.tsx` et `ConsoleItems.tsx`, avec un `Segmented` Cas un par un, Conversations,
    Prospects simulés dans l'adresse ; un seul ordre des suites dans toute la page, des filtres au lancement :
    Cas un par un, Conversations, Prospects simulés, Base de connaissances ; chaque vue a la même forme :
    explication, éléments de la console avec « Nouveau… », puis ceux fournis avec l'application en lecture
    seule dans un `Collapse`) : cas de la console en liste avec leurs attentes en puces, création et modification
    en panneau latéral (`CaseEditor.tsx`, garde de saisie), suppression par `ConfirmDialog`, cas du dépôt en lecture
    seule dans un `Collapse` ; évolution d'un indicateur en
    `DataTable` dont la ligne ouvre le passage, avancement d'un passage en `ProgressBar` HeroUI ; import et
    modification en panneau latéral, annulation et suppression par `ConfirmDialog`. Une seule action principale :
    « Lancer une évaluation » dans l'en-tête, sauf dans l'onglet Lancer où c'est le bouton du formulaire. Les
    titres des onglets et des sections sont des `h2` sous le `h1` de la page (audit strict dans
    `tests/evaluation.spec.ts`).

**Premiers contacts** (`components/campaign/FirstContacts.tsx`, `components/todo/FirstContactBatch.tsx`)

35. **Prospection par lot** : une carte « Premiers contacts » dans l'onglet Prospects de la campagne et à la fin
    d'un import dit combien de personnes l'agent peut aborder et pourquoi les autres non ; « Préparer » passe
    par un `ConfirmDialog` qui dit où arrivent les messages (ou, en mode automatique, qu'ils partent sans
    relecture), puis un Toast avec « Ouvrir À traiter ». Dans « À traiter », le type « Premiers contacts » ajoute
    « Valider les N premiers contacts affichés » au-dessus de la liste : confirmation qui invite à en relire
    quelques-uns, protégée par la garde de saisie (règle 21), Toast du résultat. Pendant la préparation, la carte
    relit l'état toutes les 3 s : « L’agent rédige les premiers contacts · 12 / 40 préparés » avec une `ProgressBar`,
    puis « 40 premiers contacts prêts dans « À traiter » » et « Les relire » (D-57).

**Onglets Agent et Réglages de campagne** (`components/campaign/CampaignAgentSetup.tsx`, `CampaignSettings.tsx`,
`CampaignReadiness.tsx`)

36. **Un enregistrement par bloc** : la fiche d'une campagne a cinq onglets, Vue d’ensemble, Prospects, Sources,
    **Agent** et **Réglages** (D-63). « Agent » réunit ce que l'agent utilise pour répondre : fiche de la campagne,
    autonomie, objet et liens validés (« Pour l’agent »), documents à joindre. « Réglages » garde le responsable et les
    programmes. Chaque bloc s'enregistre de son côté, avec un bouton secondaire et un Toast qui nomme ce qui a été
    enregistré, pour qu’il reste au plus une action principale à l’écran (celle de l’en-tête de la fiche). En tête de
    la vue d’ensemble, la carte **« Prête pour l’agent »** liste programmes, responsable, sources, fiche et liens
    (« N sur 5 », ou « Complète »), plus les documents, facultatifs, sur deux colonnes en grand écran ; chaque point
    manquant a « Compléter », qui ouvre l'onglet où le renseigner. Complète, la carte tient en une ligne pour laisser
    les chiffres de la campagne visibles. Après la création d'une campagne, on arrive sur cette carte. Les liens et le fichier à corriger le disent sous leur champ (règle 12) ; la liste des
    documents se charge par `useApi` (`Skeleton`, puis « Réessayer » en cas d'échec) ; retirer un document passe
    par un `ConfirmDialog`, puis un Toast (audit strict dans `tests/campaigns.spec.ts`).

**Écrans de l'agent ajoutés en novembre 2026** (D-48, D-50, D-51, D-53 ; brouillon régénéré)

37. **Même forme que les écrans existants** : chacun de ces écrans suit les règles 11 à 15 (Toast de succès,
    `ErrorText` ou `Alert` danger, `Skeleton`, `EmptyPanel` avec l'action suivante) et la règle 14 pour toute action à
    conséquence.
    - *Réponses proposées* (Base de connaissances, onglet `?tab=suggestions`, `knowledge/SuggestionList.tsx`) :
      une carte par question sans réponse, avec la réponse écrite par le conseiller ; l'administrateur corrige,
      range et valide ou refuse, les autres rôles lisent. Le nombre en attente est une pastille sur l'onglet.
    - *Consignes maison* (Paramètres, `settings/HouseRules.tsx`) : les règles absolues de l'agent sont rappelées en
      lecture au-dessus des champs, pour dire qu'aucune consigne ne les lève ; compteur de caractères sous chaque
      champ ; enregistrement à part de la barre commune (comme le bandeau, règle 31), Toast avec le numéro de
      version ; les versions précédentes dans leur propre zone, d'où une version se reprend.
    - *Autonomie de l'agent* (campagne, `campaign/CampaignAgentModes.tsx`) : un choix par type de message (premiers
      contacts, réponses, relances), « Réglage général (…) » par défaut. Passer un type en **Automatique, sans
      validation** passe par un `ConfirmDialog` qui dit que les messages partiront sans relecture.
    - *Relances prévues* (`followups/FollowUps.tsx`) : la prochaine relance s'affiche sur la conversation et la
      fiche, avec l'heure réelle de départ ; **Décaler** (menu) et **Annuler** (`ConfirmDialog`).
    - *Régénérer un brouillon* (`todo/DraftPanel.tsx`) : `ConfirmDialog` avec une consigne facultative et des
      consignes rapides (puces) ; la nouvelle version rappelle la consigne utilisée. Une consigne ne lève jamais une
      règle de l'agent, ce que l'écran dit.

**Information en direct** (`components/agent/useAgentActivity.ts`, `shell/AgentBubble.tsx`)

38. **Relire sans surcharger** : une donnée qui change sans action de l'utilisateur est relue par `usePolling`, vite
    (2 à 3 s) seulement pendant un traitement de l'agent, lentement sinon (15 à 30 s), et jamais quand l'onglet est
    masqué. Un changement important est annoncé poliment (`aria-live="polite"` ou Toast), jamais par un
    `alert`. Un affichage en direct ne montre que des libellés fixes et des nombres : jamais le texte du modèle
    ni le contenu d'un message (la trace complète reste dans « Décisions de l'agent »). Une durée qui avance
    (« depuis 8 s ») est calculée dans le navigateur entre deux relectures, sans requête de plus.

**Vocabulaire**

39. **Les mêmes mots partout** (console, emails, documentation destinée aux utilisateurs) :
    - **l’agent** pour le système qui lit, rédige et décide, jamais « l'assistant », « le bot » ni « le robot » ;
      **Agent IA** seulement comme auteur d'un message dans un fil (« Agent IA · validé par un conseiller ») ; la
      **mention IA** pour la phrase ajoutée sous les emails.
    - **conseiller** pour la personne qui valide (jamais « commercial » ni « opérateur »), **prospect** pour la
      personne contactée, **brouillon** pour un message de l'agent pas encore validé, **transfert** quand l'agent
      passe la main, **relance** pour un message à un prospect resté sans réponse.
    - Modes : **Assisté** (« À valider par un conseiller »), **Automatique** (« sans validation »), **Arrêté**.
    - Typographie : apostrophe courbe (’) dans tout texte visible ou lu (libellés, `aria-label`, titres) ; l'apostrophe
      droite reste réservée au code et aux commentaires.

**Données fictives**

40. **Toujours marquées** : une personne, un document ou un échange fictif (adresse `@demo.example.com`, document
    `is_demo`) porte la pastille **Fictif** (`DemoBadge`, `DemoChip`, famille « marque » de la règle 10) partout où
    il apparaît : listes et tableaux (prospects, conversations, file « À traiter », rendez-vous, documents), en-tête
    de fiche, et aussi dans les résumés (Aujourd'hui, « En cours maintenant » de la page Agent, tableau de bord).
    Le Simulateur et l'Évaluation, outils de test, l'annoncent en plus en `Alert` ou en puce dans la barre du haut
    (règle 34). Une capture ou une vidéo de démonstration ne montre que des données fictives ou celles de la
    personne qui la tourne.

**Vérification** : chaque nouvel état a son test Playwright et son audit axe (WCAG 2.2 A et AA, aucune violation grave ou critique ; sur les écrans des captures de référence, aucune violation modérée ni écart aux bonnes pratiques axe), et
le parcours est capturé avant / après.

## Tests

Trois niveaux, tous lancés par la CI (dans `frontend/`) :

| Commande | Contenu |
|---|---|
| `npm run test:unit` | fonctions pures de `src/lib` (adresses des écrans, erreurs lisibles, libellés), avec `node --test` seul (Node >= 22.18) ; fichiers dans `tests-unit/` |
| `npm run test:e2e` | tests Playwright (`tests/`) sur une API simulée, avec audit axe |
| `npm run test:visual:update` | régénère les captures de référence, dans l'image Playwright de la CI (Docker) |

**Projets Playwright** : `bureau` exécute tous les tests ; `mobile` (390 px) et `sombre` seulement ceux étiquetés
`@mobile` et `@sombre` (`test("…", { tag: ["@mobile", "@sombre"] }, …)`). Un nouvel écran ou un état important
reçoit ces étiquettes.

**Captures de référence** (`tests/visuel.spec.ts`) : les écrans principaux, sur un jeu de données fixe
(`tests/fixtures/console.ts`, horloge arrêtée), comparés à `tests/__screenshots__/` dans les trois projets ; chaque
capture vérifie aussi l'absence de défilement horizontal et passe l'audit axe. Les comparaisons ne valent que dans
l'image de la CI : hors CI, elles sont ignorées (le reste du test s'exécute). Après un changement visuel voulu,
lancer `npm run test:visual:update` (`-- -g <écran>` pour un seul écran), relire les images modifiées et les
joindre à la Pull Request. En CI, un échec dépose les captures obtenues et les différences dans l'artefact
`playwright-test-results`.

Particularités HeroUI :

- Un `Table` HeroUI a le rôle `grid` ; une ligne n'y est nommée que par son en-tête de ligne.
- Un `Select` HeroUI garde son popover en animation de sortie : attendre sa fermeture avant d'interroger
  le libellé du champ.
- Une liste HeroUI n'est pas un `<select>` : choisir une option avec l'utilitaire `choose` de `tests/select.ts`
  et vérifier la valeur avec `toHaveAttribute("data-value", …)`.
- Une zone `Collapse` s'ouvre en cliquant sur son titre.
- Lancer les tests en séquentiel ou à deux processus au plus : le serveur de test partage un port.
