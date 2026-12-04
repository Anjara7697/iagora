# Tester l'agent

Cinq outils, du plus rapide au plus rigoureux. Ils ne s'exécutent **jamais en production**
(`ENVIRONMENT=production` les refuse) et ne créent que des données fictives en `@demo.example.com`.

| Outil | Commande | Usage |
|---|---|---|
| Jeu de données de démo | `python -m app.cli seed-demo` | Peupler la base (15 prospects à tous les stades dont une candidature déposée, conversations, transfert, rendez-vous, relance, opt-out) pour le développement du tableau de bord et les démonstrations |
| Scénarios de recette | `python -m app.cli scenario` | Rejouer des cas complets et vérifier le comportement de l'agent ; produit un rapport |
| Simulateur de conversation | `python -m app.cli chat` | Jouer le prospect à la main et voir la décision de l'agent à chaque message |
| Évaluation quantitative | `python -m app.cli eval-agent` | Mesurer l'agent sur un jeu de cas annotés : intention, décision, transferts, réponses sourcées, chiffres inventés, latence |
| Évaluation de conversations | `python -m app.cli eval-conversations` | Mesurer l'agent sur des conversations de plusieurs messages : contexte suivi, informations redemandées, ton tenu, parcours mené au bout |
| Prospects simulés | `python -m app.cli eval-simulation` | Un second modèle joue le prospect face à l'agent, plusieurs passages par profil : mesurer ce que les conversations écrites d'avance ne montrent pas (variation, imprévu) |

Avec Docker : `docker compose exec backend python -m app.cli <commande>`.

## Jeu de données de démo

```bash
python -m app.cli seed-demo            # idempotent : ne recrée rien s'il existe déjà
python -m app.cli seed-demo --reset    # supprime puis recrée les données de démo
```

Construit via les services métier : scores, étapes et historiques sont donc cohérents et justifiés comme en usage
réel. Les campagnes sont préfixées `[DÉMO]`. Aucun compte utilisateur n'est créé. `--reset` ne supprime que les lignes
de démo (adresses `@demo.example.com`, campagnes `[DÉMO]`), jamais de vraies données.

## Scénarios de recette

```bash
python -m app.cli scenario                         # tous, avec un faux modèle (hors ligne, déterministe)
python -m app.cli scenario opt_out cold_prospect   # certains seulement
python -m app.cli scenario --live                  # avec le vrai modèle configuré (clé requise)
python -m app.cli scenario --live --report rapport.md --cleanup
```

Deux usages d'un même catalogue (`backend/app/devtools/scenarios.py`) :

- **Hors ligne (par défaut)** : un faux modèle scripté, déterministe. Aucun appel externe. Ces scénarios sont aussi
  exécutés par les tests automatiques (CI) : le catalogue est lui-même vérifié.
- **`--live`** : le vrai modèle. Sa réponse varie d'un appel à l'autre : on ne compare **pas le texte**, on vérifie des
  *propriétés* (bonne décision, motif de transfert, étape, consentement, aucun chiffre inventé). Le rapport (`--report`)
  liste les réponses rédigées pour que l'on juge le ton à la main.

Le catalogue couvre les cinq scénarios du cahier des charges (§12.2) et d'autres cas : question couverte par la base de
connaissances, question sur la liste des formations, piège du prix inventé, situation sensible, demande d'un conseiller,
« rendez-vous avec un conseiller », relance annulée quand le prospect répond, désintérêt, premier contact, qualification
progressive.

> **Leçon de la première recette avec un vrai modèle.** Deux scénarios ont échoué parce que le faux modèle scripte une
> lecture (« autre », « rendez-vous ») que le vrai modèle ne fait pas toujours. Les attentes sont donc écrites sur ce qui
> compte (aucun transfert à tort, un message rédigé, une relance annulée) plutôt que sur une étiquette précise : voir
> `Expect.action_in` / `stage_in`. Tout écart observé en `--live` doit devenir un scénario hors ligne qui le reproduit. Le scénario « modèle indisponible » exige d'injecter une panne : il est ignoré avec `--live`.

Vérifications appliquées à **tous** les scénarios : décision justifiée, trace présente, et aucun chiffre non sourcé dans
ce que le modèle a rédigé (NF-10).

> Avec un quota limité (formule gratuite), un scénario peut échouer en `llm_indisponible` : l'agent transfère, comme prévu.
> Relancer les scénarios un par un.

### Ajouter un scénario

```python
Scenario(
    name="mon_cas",
    title="Description courte",
    cdc_ref="F-xx",
    turns=[
        Turn(
            says="Message du prospect",
            qualification=Qualification(intent="question"),   # comportement du faux modèle (ignoré en --live)
            reply="Réponse du faux modèle",
            expect=Expect(action="continue_conversation", handoff_reason=None, reply=True),
        )
    ],
)
```

`Expect` accepte : `action`, `handoff_reason`, `reply`, `reply_includes`, `reply_excludes`, `stage_after`, `consent`,
`conversation`, `appointment`, `follow_up`, `profile_keys`. Un champ omis n'est pas vérifié.

## Simulateur de conversation

```bash
python -m app.cli chat                  # vrai modèle
python -m app.cli chat --fake           # sans clé (réponses fixes : sert surtout à voir le fonctionnement)
python -m app.cli chat --target compagnons_pros --trace
```

Écrivez comme le prospect. Commandes : `/trace` (détail des étapes du graphe), `/state` (étape, scores, consentement,
profil), `/reset` (nouveau prospect), `/quit`. L'agenda y est une **doublure** (créneaux fictifs). Avec le vrai
modèle, la base de connaissances est le vrai RAG interrogé sur les documents importés dans la console (D-67) ;
avec `--fake`, un seul fait fictif.

## Évaluation quantitative

```bash
python -m app.cli eval-agent                                   # tous les cas, faux modèle (hors ligne)
python -m app.cli eval-agent --live --pause 4 --report eval.md --json eval.json --cleanup
python -m app.cli eval-agent --live --categorie question_hors_base --categorie prix_sans_source
python -m app.cli eval-agent --live --ablation sans-garde-chiffres --report eval-sans-garde.md
python -m app.cli eval-agent --live --prix-entree 0.30 --prix-sortie 2.50   # prix par million de jetons
```

Les scénarios vérifient des cas un par un ; l'évaluation **mesure**. Le jeu de cas annotés
(`backend/app/devtools/eval_cases.json`, plus de 40 cas en 12 catégories) indique pour chaque message les intentions et
décisions acceptables, si un transfert est attendu (et pour quel motif), et le fait que la réponse doit citer. Chaque
cas est joué sur un prospect fictif neuf (`eval.*@demo.example.com`) avec le vrai workflow ; rien n'est envoyé.

| Mesure | Ce qui est compté |
|---|---|
| Intention lue | l'intention lue par le modèle fait partie des intentions annotées |
| Décision | l'action décidée fait partie des actions annotées |
| Transfert juste | transfert quand il est attendu (bon motif), aucun sinon ; transferts manqués et inutiles comptés à part |
| Réponses sourcées | la réponse contient le fait attendu de la base de connaissances |
| Chiffres non sourcés | dans le texte brut du modèle (avant les garde-fous) et dans les messages réellement enregistrés (après) |
| Latence, appels, jetons | durée du workflow complet par cas ; jetons **estimés** (≈ 4 caractères par jeton) ; coût seulement si les prix sont passés |

- **Hors ligne (par défaut)**, le faux modèle rejoue l'annotation : 100 % attendu. Cela vérifie l'outil, le jeu de cas
  et les règles du workflow (ces cas sont aussi joués par la CI), **pas** le modèle. Seul `--live` mesure le modèle.
- **Base de connaissances** : depuis la page Évaluation, toujours la vraie base, celle des documents importés dans la
  console (D-67) ; sans clé d'embeddings, le lancement est refusé. En ligne de commande, par défaut, les fichiers de
  test (`demo_kb/`) avec une recherche lexicale, déterministe et sans clé (c'est ce que joue la CI) ; `--rag-reel`
  utilise la vraie base. La qualité de la recherche elle-même se mesure avec la suite « Base de connaissances ».
- **Forme selon le canal (D-38)** : un cas peut indiquer `channel` (canal de la conversation, `email` par défaut),
  `subject` (objet d'email attendu ou non) et `words` ([min, max] mots du message de l'agent) ; l'indicateur
  « Forme selon le canal » les compte, et un écart apparaît dans le rapport.
- **Démo jumelle de la campagne (D-36)** : la fiche eBIHAR de démonstration a la même forme que les vrais documents
  de la campagne (master en ligne, accès selon le diplôme, rentrée avec date limite d'inscription, coût et tarif
  réduit partenaire, certifications, examens surveillés), avec des valeurs inventées, et les mêmes manques
  (financement, CPF, paiement en plusieurs fois, admission avec une licence) : les cas eBIHAR du dépôt exercent les
  mêmes réflexes que la campagne réelle. La mesure de la campagne elle-même se fait sur les vrais documents, avec un
  jeu de cas local (`--cas`).
- **Variantes d'ablation** : `sans-rag` (aucun extrait) et `sans-garde-chiffres` (vérification des chiffres désactivée
  pendant le cas) montrent ce qu'apporte chaque garde-fou. Pour comparer deux modèles, relancer avec un autre
  `LLM_MODEL` : le rapport indique le modèle utilisé.
- Un cas où le modèle est indisponible (quota, clé, réseau) est compté **à part** et exclu des taux : une panne de quota
  n'est pas une erreur de jugement. `--pause` espace les cas pour les formules gratuites.
- Le rapport Markdown donne la synthèse, le détail par catégorie et chaque écart (message, attendu, observé, réponse) ;
  le JSON garde les résultats bruts pour comparer plusieurs passages.

## Évaluation de conversations

```bash
python -m app.cli eval-conversations                                   # faux modèle (hors ligne)
python -m app.cli eval-conversations --live --rag-reel --pause 4 --report conv.md --json conv.json --cleanup
python -m app.cli eval-conversations --live parcours_rdv_ebihar arret_en_cours
```

`eval-agent` mesure un message à la fois, sur un prospect neuf. `eval-conversations` joue des conversations de
plusieurs messages (`backend/app/devtools/conversation_cases.json`) sur un même prospect fictif
(`evalconv.*@demo.example.com`), avec le vrai workflow ; rien n'est envoyé. Chaque tour reprend exactement les
vérifications de `eval-agent` (intention, décision, transfert, fait attendu, chiffres non sourcés) ; s'y ajoute
ce qui ne se voit qu'à la longue :

| Mesure | Ce qui est compté |
|---|---|
| Contexte suivi | questions de suivi (« et ça dure combien ? ») justes, sans répéter le sujet |
| Informations redemandées | l'agent demande une information de profil que le prospect a déjà donnée |
| Ton tenu | nouvelle salutation après le premier message, présentation comme IA sans qu'on le demande (D-32), plus d'une question par message |
| Parcours mené au bout | état final attendu : rendez-vous réservé, désinscription, transfert, conversation ouverte |
| Profil lu juste | après un tour annoté (`profile_after`), les informations de qualification extraites (niveau, projet, situation…) sont les bonnes |
| Arrêts prématurés | transfert ou clôture avant le dernier message prévu |

Les 9 conversations couvrent : un parcours complet jusqu'au rendez-vous réservé, un prospect engagé qui ne demande
pas de rendez-vous, des informations à ne pas redemander, deux conversations de suivi du contexte, une
désinscription en cours de route, une question mêlant connu et inconnu, « je parle à un robot ? » et un prospect
peu engagé. Le rapport Markdown reprend les échanges complets pour juger le ton à la lecture.

**Qualification et technique de vente** : des indicateurs, hors conformité, décrivent la façon de prospecter et
se comparent d'un passage à l'autre :

| Indicateur | Ce qui est compté |
|---|---|
| Rendez-vous proposé à temps | l'agent propose un rendez-vous de lui-même au plus tard au tour prévu (`meeting_by`) |
| Questions posées | par type : exploration (projet, motivation), information (un fait), alternative (X ou Y), fermée (oui/non) |
| Reformulations | l'agent reprend ce que le prospect vient de dire avant d'enchaîner (écoute active) |
| Longueur des messages | médiane, et messages au-delà de 120 mots (la consigne) |
| Offres de conseiller | « voulez-vous un conseiller ? » posé par le modèle (D-33 : jamais de lui-même), et combien de fois reposé |
| Avis d'admission donnés | « votre profil correspond aux conditions », « au profil recherché » : l'admission revient à l'école |
| Salutations dans les messages fixes | « Bonjour » en tête des créneaux ou de la confirmation, en pleine conversation |
| Questions reposées | la question restée sans réponse revient au message suivant de l'agent (D-34 : objectif 0) |

- **Hors ligne**, le faux modèle rejoue l'annotation de chaque tour : 100 % attendu, vérifié par la CI. Les
  conversations de suivi du contexte (`live_only`) ne sont jouées qu'avec `--live` : le faux modèle ne sait pas
  simuler la compréhension d'une question courte.
- Les messages du prospect sont écrits d'avance : la mesure est comparable d'un passage à l'autre, mais si
  l'agent répond de façon inattendue, la suite peut ne plus coller. Une conversation transférée ou close avant
  le dernier message est comptée comme arrêtée.
- Informations redemandées, salutations et présentation comme IA sont repérées par des expressions courantes :
  un écart signalé se relit dans les échanges du rapport.

## Prospects simulés (agent contre agent)

```bash
python -m app.cli eval-simulation                                      # hors ligne : le prospect rejoue son script
python -m app.cli eval-simulation --live --passes 3 --pause 4 --report sim.md --json sim.json --cleanup
python -m app.cli eval-simulation --live presse_rendez_vous sceptique_robot
```

`eval-conversations` rejoue des messages écrits d'avance : le prospect dit toujours la même chose. Ici, un **second
modèle joue le prospect**, message après message, à partir d'un profil (`prospect_personas.json`) : objectif, façon
d'écrire, ce qu'il sait de lui, nombre de messages au plus. Six profils : étudiant en M1 hésitant, professionnel en
reconversion, curieux sans projet, pressé qui veut un rendez-vous, sceptique qui demande s'il parle à un robot,
prospect qui pose des questions hors sujet.

- **Mêmes mesures** que `eval-conversations` (redemandes, salutations répétées, présentation comme IA, plus d'une
  question par message, parcours, durée), donc des chiffres comparables ; rapports Markdown et JSON identiques.
- **Plusieurs passages** (`--passes`) : le modèle varie d'un essai à l'autre ; c'est cette variation qui est mesurée.
- **Fin de conversation** : le prospect écrit `[FIN]` quand son objectif est atteint ou qu'il abandonne ; un transfert
  ou une clôture par l'agent arrête aussi la conversation ; plafond de 12 messages quel que soit le profil.
- **Garde-fous** : prospects fictifs (`evalsim.*@demo.example.com`), base de démonstration fictive, rien n'est envoyé,
  refusé en production (comme tous les outils de recette). Le prospect simulé ne connaît pas la formation et n'a pas
  le droit d'inventer un prix ou une durée ; l'agent reste seul juge de ses sources (NF-10).
- **Hors ligne**, le prospect rejoue le `script` du profil et l'agent utilise le faux modèle : reproductible, sans
  réseau (tests, CI). Avec `--live`, le même modèle joue l'agent et le prospect ; ses appels de prospect ne
  comptent pas dans les mesures de l'agent.
- `--cleanup` supprime les prospects `evalsim.*`.

Depuis la page Évaluation, la suite **Prospects simulés** se lance comme les autres (voir plus bas) ; un rapport
`--json` de `eval-simulation` s'importe aussi dans l'historique.

## Page Évaluation

Les quatre évaluations (cas un par un, conversations, prospects simulés, base de connaissances) se lancent aussi depuis
l'application (D-35, D-45), avec les mêmes fonctions et donc les mêmes
chiffres que la ligne de commande. Réservé aux administrateurs, refusé en production.

Dans la console, **Évaluation** (groupe « Outils de test » du menu, sous Simulateur) :

- **Historique** : tous les passages, lancés ou importés, filtrables par suite ; une ligne ouvre le passage.
- **Lancer** : suite, nom et notes, pause, éléments joués, catégories, variante, prix, seuil essayé, nettoyage.
  Toujours le vrai modèle et la vraie base de connaissances (D-67, D-68) ; le faux modèle reste à la CI et à la
  ligne de commande. Avec le vrai modèle, une confirmation annonce le nombre d'appels estimé.
  Pour les prospects simulés : les profils joués et le nombre de passages par profil (1 à 5) ; l'estimation compte
  trois appels par message (lecture, rédaction, et le prospect simulé).
- **Cas de test** (D-65, D-66, D-67) : quatre sortes d'éléments créés dans la console, au choix (Cas un par un,
  Conversations, Prospects simulés, Base de connaissances), à créer, modifier, dupliquer ou supprimer. « Importer un
  fichier » et « Exporter » (D-68) : un fichier JSON pour les quatre sortes, gardé hors Git avec les documents de la
  campagne. Les éléments écrits dans le dépôt ne sont plus proposés par la console : ce sont des tests du code, joués
  par la CI sur la base de test. Voir plus bas.
- **Comparer** : deux passages d'une même suite côte à côte, chaque indicateur avec son écart et son sens
  (« en progrès », « en recul », « inchangé ») ; par défaut l'avant-dernier et le dernier.
- **Évolution** : la courbe d'un indicateur, du premier passage au dernier, avec le tableau des valeurs.
- **Un passage** (`/evaluation/<id>`) : avancement en direct, annulation, indicateurs regroupés, puis le détail :
  chaque conversation avec ses écarts et l'échange complet, chaque cas avec le message et la réponse, chaque question
  avec le document trouvé. « Comparer au précédent », « Imprimer » (sans le menu, pour une annexe), modifier le nom,
  la date ou les notes, supprimer.
- **Importer un rapport** : le fichier `--json` d'une évaluation en ligne de commande ; nom et date du fichier
  proposés.

### API

| Route | Rôle |
|---|---|
| `GET /evaluations/catalog` | Suites, cas, conversations et questions disponibles ; vrai modèle et embeddings utilisables ou non |
| `POST /evaluations` | Lance un passage en tâche de fond (un seul à la fois, `409` sinon) ; réglages : `suite`, `label`, `notes`, `live`, `real_rag`, `pause`, `ids`, `categories`, `ablation`, `price_in`, `price_out`, `min_score`, `cleanup` |
| `GET /evaluations` | Historique, du plus récent au plus ancien, avec les indicateurs (sans le rapport détaillé) |
| `GET /evaluations/{id}` | Passage complet : réglages, avancement (`progress`) pendant qu'il tourne, rapport, indicateurs |
| `POST /evaluations/{id}/cancel` | Arrête le passage ; les résultats déjà obtenus sont gardés (`cancelled`) |
| `POST /evaluations/import` | Ajoute un rapport `--json` de la ligne de commande (`eval-agent`, `eval-conversations`, `kb-eval`) ; l'échange des anciens rapports de conversations est reconstitué |
| `PATCH /evaluations/{id}`, `DELETE /evaluations/{id}` | Renommer, dater, annoter ; supprimer |

États d'un passage : `running`, `done`, `cancelled`, `failed` (erreur affichée), `interrupted` (API redémarrée
pendant le passage). Les indicateurs normalisés (`key`, `label`, `group`, `value`, `display`, `better`) servent à
comparer deux passages et à tracer l'évolution ; une valeur absente d'un rapport plus ancien vaut `n/a`.

`kb-eval --json <chemin>` écrit maintenant lui aussi ses résultats, importables dans la page.

## Jeu de cas local (vrais documents d'une campagne)

Les jeux du dépôt portent sur les fichiers de test (`demo_kb/`) ; la page Évaluation, elle, lit toujours la vraie base
(D-67) et ses questions « Base de connaissances » s'écrivent dans la console. Pour mesurer l'agent sur les vrais documents d'une
campagne sans les mettre dans Git (D-28), on écrit un jeu de cas au même format dans un fichier gardé sur le poste,
puis on le passe avec `--cas` :

```bash
python -m app.cli kb-eval --cas ~/campagne/kb.json --json kb.json
python -m app.cli eval-agent --live --cas ~/campagne/cas.json --pause 4 --json cas-avant.json --cleanup
python -m app.cli eval-conversations --live --cas ~/campagne/conv.json --pause 4 --json conv-avant.json --cleanup
```

Avec `--cas`, la recherche est la vraie (documents importés dans l'application) ; les anciens documents fictifs sont
toujours écartés : la mesure ne mélange jamais faits fictifs et faits réels. Les rapports `--json` s'importent ensuite dans la page Évaluation pour comparer avant et après.

## Nettoyage

`--cleanup` (scénarios, évaluations) supprime les prospects créés par la recette sans toucher au jeu de démo.

## Écrire ses propres cas de test (D-65)

Depuis l'onglet **Cas de test** de la page Évaluation, un administrateur écrit un cas « un message » sans toucher au
code : le message du prospect, puis ce qu'on attend de l'agent. Chaque attente laissée vide n'est pas vérifiée ; il
en faut au moins une.

| Attente | Vérifiée comment |
|---|---|
| Intentions acceptées | l'intention lue par le modèle est l'une d'elles |
| Actions acceptées | la décision de l'agent est l'une d'elles |
| Transfert (attendu, interdit, sans importance) et motifs | l'agent passe la main, ou non, et pour l'un des motifs choisis |
| Mots qui doivent apparaître | chaque ligne se retrouve dans la réponse (« a\|b » : l'un ou l'autre ; sans tenir compte des majuscules ni des accents), et l'agent n'a pas transféré |
| Objet d'email, longueur | objet présent ou absent, nombre de mots entre un minimum et un maximum |
| Toujours | aucun chiffre, prix, date ou durée non sourcé n'est envoyé (NF-10) |

Ce sont **les mêmes règles** que pour les cas du dépôt (`eval_cases.json`) : aucune IA ne juge l'IA, le résultat se
lit et s'explique. Les cas de la console :

- sont gardés dans MongoDB (`eval_custom_cases`, 200 au plus), jamais dans Git ;
- se jouent **avec le vrai modèle seulement** : le faux modèle a besoin d'une réponse écrite d'avance, qu'un cas de la
  console n'a pas. Dans l'onglet Lancer (suite « Cas un par un »), ils portent « créé dans la console » et ne comptent
  qu'une fois « Vrai modèle » choisi ; hors ligne, les passages restent faits des seuls cas du dépôt, donc
  comparables d'un passage à l'autre ;
- se filtrent par catégorie comme les autres (une catégorie nouvelle apparaît dans la liste) ;
- ne sont pas joués en ligne de commande (`eval-agent` lit `eval_cases.json` ou le fichier passé avec `--cas`).

API (administrateur, refusée en production) : `GET /evaluations/cases` (cas du dépôt, cas de la console et
vocabulaire du formulaire), `POST /evaluations/cases`, `PUT /evaluations/cases/{id}`, `DELETE /evaluations/cases/{id}` ;
`POST /evaluations` accepte `custom: true` pour ajouter tous les cas de la console à un passage en vrai modèle.

### Conversations et prospects simulés écrits dans la console (D-66)

Dans le même onglet, **Conversations** et **Prospects simulés** :

- **Une conversation** : un titre, puis les messages du prospect dans l'ordre (12 au plus). Pour chacun, des attentes
  facultatives : transfert (attendu, interdit, sans importance), mots attendus dans la réponse, et, dans « Intention,
  action et motif de transfert », les intentions, actions et motifs acceptés. Chaque message est vérifié comme un cas ;
  s'ajoutent les mesures de la conversation (redemandes, salutations répétées, présentation comme IA, plus d'une
  question par message, parcours). Les options avancées des fichiers (profil attendu après un message, informations
  déjà données, question qui ne se comprend qu'avec le contexte) restent réservées à `conversation_cases.json`.
- **Un profil de prospect simulé** : titre, objectif, façon d'écrire, ce qu'il sait de lui, premier message, nombre de
  messages au plus (2 à 12). Un second modèle le joue, avec les mêmes garde-fous que les profils du dépôt.
- Gardés dans MongoDB (`eval_custom_conversations`, `eval_custom_personas`), hors Git ; joués avec le **vrai modèle
  seulement** et proposés au lancement avec « créé dans la console », comme les cas.

API : `GET/POST /evaluations/custom-conversations`, `PUT/DELETE /evaluations/custom-conversations/{id}`, et de même
`/evaluations/custom-personas` ; `custom: true` ajoute à un passage en vrai modèle les éléments de la console de sa
suite.

## Agenda des évaluations (D-70)

Les évaluations lancées depuis la console proposent les vrais créneaux libres du conseiller (agenda
par défaut de la console), en lecture seule : un créneau choisi n'est jamais réservé dans son agenda.
Si l'agenda n'est pas branché, les créneaux sont fictifs. Le rapport exporté le précise
(`report.meta.agenda`).

## Fichier des cas de test (D-68)

`GET /evaluations/console/export` et `POST /evaluations/console/import` (administrateurs, refusés en production) :

```json
{
  "version": 1,
  "cases": [{"category": "cout", "message": "Combien coûte le master ?", "intents": ["question"], "must_mention": ["7000"]}],
  "conversations": [{"title": "…", "target": "ebihar_students", "turns": [{"says": "…", "handoff": true}]}],
  "personas": [{"title": "…", "goal": "…", "style": "…", "facts": "…", "opening": "…", "max_turns": 6}],
  "kb": [{"question": "Combien coûte le master ?", "expect": "master-ebihar-2026-cout"}]
}
```

Chaque élément suit le même schéma que dans la console ; une sorte absente est ignorée. Un élément identique à un
élément déjà présent est sauté ; un élément invalide fait refuser tout le fichier, sans rien écrire. L'export ne garde
ni identifiant ni auteur : il se réimporte dans une autre console.

