# Décisions techniques

Les choix qui structurent le projet, avec leur raison. Le but : qu'un successeur sache **pourquoi** avant
de changer quelque chose. Format : contexte, décision, conséquences. Ajouter une entrée à chaque choix
important (numéro suivant, date, statut).

Statuts : **Adoptée** · **À revoir** (encore valable, mais à réexaminer) · **Remplacée**.

---

## D-01 — Python, FastAPI et LangGraph

*Septembre 2026 · Adoptée*

**Contexte.** Le cahier des charges (§9.1) demande un backend Python et un workflow agentique traçable.

**Décision.** FastAPI + Pydantic v2 + SQLAlchemy 2 asynchrone pour l'API ; LangGraph pour le workflow,
LangChain uniquement comme couche d'accès aux modèles.

**Conséquences.** Le graphe est explicite (nœuds et transitions visibles, graphe Mermaid généré depuis
le code) et chaque exécution est traçable. LangChain reste confiné à `integrations/llm/`.

## D-02 — Le modèle lit et rédige, les règles décident

*Octobre 2026 · Adoptée*

**Contexte.** Un modèle de langage peut se tromper ou inventer. Les décisions commerciales (transfert,
rendez-vous, clôture) doivent être justifiables (OB-05) et ne jamais exclure un prospect de façon
autonome (art. 22 RGPD).

**Décision.** Le modèle produit une **sortie structurée** (intention, profil, confiance) et rédige le
texte. Le choix de l'action est fait par du code (`graph/policy.py::decide`), avec une justification
pour chaque décision. STOP et cas sensibles sont détectés par mots-clés, sans modèle.

**Conséquences.** Comportement prévisible et testable ; les seuils sont des valeurs de conception à
valider avec DATUM (en tête de `policy.py` et `services/scoring.py`).

## D-03 — Ports et adaptateurs

*Octobre 2026 · Adoptée*

**Contexte.** Plusieurs connecteurs étaient incertains (LinkedIn, Meta, agenda IONOS ou Google) et le
fournisseur de modèle devait rester interchangeable (NF-01, NF-02).

**Décision.** Le graphe ne dépend que d'interfaces (`graph/ports.py`). Chaque service est un adaptateur
choisi par configuration.

**Conséquences.** Changer Gemini pour OpenAI = une variable d'environnement. Le parcours complet se
teste avec des doublures. Coût : un peu plus de code de « plomberie ».

## D-04 — Gemini 2.5 Flash par défaut

*Octobre 2026 · Adoptée*

**Contexte.** Besoin d'un modèle rapide, peu coûteux, bon en français et en sortie structurée, avec
des embeddings chez le même fournisseur.

**Décision.** `gemini-2.5-flash` pour le texte, `gemini-embedding-001` pour le RAG, une seule clé.

**Conséquences.** Une seule dépendance externe pour l'IA. À vérifier avant la production : offre
payante (conditions d'utilisation des données) et quotas réels. Changer de modèle d'embeddings impose
`kb-reindex`.

## D-05 — PostgreSQL pour le métier, MongoDB pour les conversations

*Octobre 2026 · Adoptée*

**Contexte.** Le cahier des charges (§9.5) prévoit les conversations dans MongoDB.

**Décision.** Tables métier dans PostgreSQL ; un document MongoDB par conversation, messages embarqués.
Le contenu d'un message n'existe qu'à un seul endroit.

**Conséquences.** Pas de transaction entre les deux bases : toutes les écritures sont idempotentes
(identifiants externes) et réparables par rejeu. Limite de 16 Mo par conversation, largement suffisante.

## D-06 — RAG dans PostgreSQL (pgvector) plutôt qu'une base vectorielle dédiée

*Octobre 2026 · Adoptée*

**Contexte.** Quelques dizaines de documents, filtrage par programme, besoin de simplicité d'exploitation.

**Décision.** Extension pgvector dans la base existante, similarité cosinus, seuil de pertinence
`RAG_MIN_SCORE`.

**Conséquences.** Une base de moins à exploiter et à sauvegarder. À revoir seulement si le volume
devient très important.

## D-07 — Mode assisté par défaut

*Octobre 2026 · Adoptée*

**Contexte.** L'agent écrit à de vraies personnes au nom de DATUM.

**Décision.** Trois modes globaux : **assisté** (défaut, brouillons validés par un conseiller),
**auto** (administrateurs) et **manuel** (arrêt d'urgence accessible à tout conseiller).

**Conséquences.** Aucun message ne part sans validation humaine tant que l'auto n'est pas activé.
Charge de validation pour les conseillers : c'est voulu pendant la mise en route.

## D-08 — Tâches de fond dans le processus de l'API, protégées par un bail

*Octobre 2026 · À revoir*

**Contexte.** Le cahier des charges évoquait APScheduler ou Celery + Redis. Le volume attendu est faible.

**Décision.** Trois boucles `asyncio` dans le processus FastAPI (file de l'agent, relances, email). Un
bail MongoDB garantit une seule exécution par boucle et par conversation, même avec plusieurs instances.

**Conséquences.** Pas de broker à exploiter. Recommandation : un seul processus API. À revoir si la
charge augmente : extraire un worker dédié.

## D-09 — Email par IMAP/SMTP standard, réglable depuis la console

*Octobre 2026 · Adoptée*

**Contexte.** La boîte IONOS dédiée n'était pas encore disponible, et DATUM pourrait changer de fournisseur.

**Décision.** Bibliothèque standard Python (`imaplib`, `smtplib`), détection automatique des serveurs,
réglage depuis la console (mot de passe chiffré), sécurité par défaut : relève et envoi désactivés,
bac à sable de destinataires.

**Conséquences.** Fonctionne avec n'importe quelle boîte IMAP/SMTP. Microsoft 365 en OAuth n'est pas
géré. Recette sur la vraie boîte encore à faire.

## D-10 — Google Calendar par conseiller + Zoom

*Octobre 2026 · À revoir*

**Contexte.** Question ouverte avec DATUM : agenda Google ou IONOS ?

**Décision.** Google Calendar (compte de service, agenda partagé par chaque conseiller) et Zoom
Server-to-Server OAuth, derrière le port `Calendar`. Sans agenda : transfert au conseiller.

**Conséquences.** À confirmer avec DATUM. Si l'agenda est IONOS, il suffit d'écrire un autre adaptateur
du port `Calendar` (CalDAV par exemple), sans toucher au graphe.

## D-11 — Uniquement les API officielles

*Septembre 2026 · Adoptée*

**Contexte.** LinkedIn et Meta encadrent strictement l'automatisation (S-08).

**Décision.** Aucun scraping, aucune automatisation de navigateur sur les plateformes sociales.

**Conséquences.** Les connecteurs LinkedIn et Meta attendent des accès API officiels ; ils sont bloqués
tant qu'ils ne sont pas accordés.

## D-12 — Documentation dans le dépôt, version courte dans Notion

*Octobre 2026 · Adoptée*

**Contexte.** La documentation doit suivre le code et être livrée avec lui.

**Décision.** Documentation technique en Markdown dans `docs/`, mise à jour dans la même Pull Request
que le code. Notion porte l'accueil du projet, le suivi des tâches et le guide utilisateur.

**Conséquences.** En cas de désaccord, `docs/` fait foi.

## D-13 à D-28 — Décisions du 12 novembre 2026 (fin de la feuille de route d'audit)

*12 novembre 2026 · Adoptées par le responsable du projet. Celles marquées **DPO** sont des propositions à faire
valider par le DPO avant un pilote avec de vrais prospects.*

**Contexte.** La feuille de route issue de l'audit ([audit/reports/MODERNIZATION_ROADMAP.md](audit/reports/MODERNIZATION_ROADMAP.md)
§5) attendait ces arbitrages pour les lots 6, 7 et 10 et pour plusieurs règles métier.

| N° | Sujet | Décision | Mise en œuvre |
|---|---|---|---|
| D-13 | Sauvegardes hors serveur | Copie chiffrée vers un stockage objet S3 (Scaleway, OVH, Backblaze B2…) avec `rclone` ; l'accès et la clé de chiffrement sont configurés sur le serveur par le responsable, jamais dans Git | Lot 6 |
| D-14 | Alertes | Healthchecks.io (sauvegarde manquante ou en échec) et UptimeRobot (API injoignable), alertes par email | Lot 6 |
| D-15 | Environnement du pilote | Une instance `prod` séparée (`ENVIRONMENT=production`, simulateur coupé, documents fictifs exclus) ; `dev` reste l'instance d'essai | Lot 6, `deploiement.md` |
| D-16 | Mode automatique | Refusé en production pendant le pilote : chaque réponse est validée par un conseiller | Lot 6 |
| D-17 | **DPO** Conservation des prospects | Effacement automatique 3 ans après le dernier contact venant du prospect, purge planifiée chaque semaine | Lot 7 |
| D-18 | **DPO** Traces techniques | Décisions de l'agent (`agent_runs`) gardées 12 mois ; événements déjà traités (`agent_events`) 30 jours | Lot 7 |
| D-19 | **DPO** Rétention des sauvegardes | 7 jours sur le serveur, 30 jours hors serveur : un prospect effacé disparaît de toutes les copies en 30 jours au plus | Lot 6 |
| D-20 | Rétablir un consentement | Réservé à l'administrateur (déjà le cas) avec un **motif obligatoire** (preuve écrite, ex. « email du 12/11 ») enregistré dans `consent_events` | Règles métier |
| D-21 | Fuseau horaire | Le fuseau des Paramètres (Europe/Paris par défaut) s'applique partout (créneaux, relances) et l'heure proposée au prospect le précise | Règles métier (BIZ-003) |
| D-22 | Conseiller qui quitte l'équipe | Un conseiller désactivé compte comme « non affecté » : le rendez-vous va au responsable de campagne, sinon à l'agenda par défaut, sinon transfert | Règles métier (BIZ-002) |
| D-23 | Visibilité des prospects | Cloisonnement : un conseiller voit les prospects des campagnes dont il est responsable et ceux qui lui sont affectés ; la file « À attribuer » est réservée à l'administrateur ; administrateur et observateur voient tout. Filtrage côté serveur | Cloisonnement (SEC-006) |
| D-24 | **DPO** Personne effacée qui réécrit | Confirmé : sa fiche est recréée en consentement retiré ; un conseiller peut lui répondre, l'agent ne la relance jamais sans nouvel accord | Existant |
| D-25 | Modèle de langage | Clé Gemini **payante** obligatoire avant tout prospect réel (données non réutilisées) et accord de sous-traitance inscrit au registre (**DPO**) | Check-list de mise en production |
| D-26 | **DPO** Base légale des leads Meta | Consentement coché dans le formulaire Meta ; sans lui, le lead est créé sans consentement et l'agent ne lui écrit pas avant confirmation par un conseiller | Règles métier |
| D-27 | Seuils et termes sensibles | Réglables par l'administrateur dans Paramètres (bornés, valeurs actuelles par défaut) ; les valeurs restent à confirmer par DATUM | Seuils réglables |
| D-28 | Sessions et accès | Lot 10 fait avant la soutenance, en dernier et dans une PR à part ; double authentification des administrateurs reportée (évolution) ; documents officiels de la base de connaissances fournis et importés par le responsable | Lot 10, `rag.md` |

**Conséquences.** Les lots 6, 7 et 10 et le cloisonnement sont réalisés dans des PR séparées. Tant que le DPO n'a
pas validé D-17, D-18, D-19, D-24, D-25 et D-26, aucun prospect réel n'est traité en production.

## D-29 — Prospection sortante : premiers contacts après un import

*13 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Les listes importées (salons, webinaires, événements de DATUM) réunissent des personnes qui ont
accepté d'être recontactées. Le responsable veut qu'elles soient abordées dans le contexte de leur campagne,
sans préparer chaque premier message à la main.

**Décision.**
- L'agent n'écrit **en premier** (premier contact) qu'à une personne dont le consentement est **accordé** : case
  de l'import, colonne « consentement » du fichier (oui / non, ligne par ligne), case d'un formulaire, accord
  enregistré par un conseiller. Une personne qui écrit d'elle-même reçoit toujours sa réponse ; un désinscrit
  n'est jamais contacté.
- Depuis la campagne (onglet Prospects) ou à la fin d'un import, « Préparer les premiers contacts » met en file
  un premier message pour chaque personne éligible : consentement accordé, adresse email, étape « Nouveau » de
  cette campagne, jamais contactée. En mode assisté, chacun devient un brouillon « Premier contact » dans
  « À traiter », validable un par un ou par page après relecture.
- Les premiers contacts validés partent dans la fenêtre d'envoi des Paramètres, cinq par passage de la boîte
  (environ 300 par heure), pour ménager sa réputation et ses limites d'envoi.

**À confirmer avec le DPO.** La mention ou la case d'accord du formulaire d'inscription à l'événement : c'est elle
qui permet de cocher le consentement à l'import.

## D-30 — Remise à zéro des données d'une instance d'essai

*13 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Avant une réunion ou une démonstration, `dev` doit repartir d'une console vide (prospects,
campagnes, base de connaissances), sans perdre comptes, connecteurs ni réglages.

**Décision.** Commande `python -m app.cli reset-dev-data` : aperçu par défaut, effacement avec `--apply`,
refusée en production, sauvegarde faite juste avant par le responsable (`deploiement.md` §7 bis). C'est un outil
d'exploitation de l'instance d'essai, qui ne contient que des données de test : il efface toutes ses données
métier, pas seulement les fiches en `@demo.example.com`.

## D-31 — Mises à jour automatiques des dépendances : mensuelles, sans version majeure

*16 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Dependabot (AUDIT-OPS-004) ouvrait chaque lundi une PR par écosystème, plus une PR séparée pour
chaque version majeure (pytest, types Node, icônes) : huit PR en une journée, dont plusieurs à refuser.

**Décision.** Une PR groupée par écosystème le 1er de chaque mois (pip, npm, images Docker, actions), une seule
ouverte à la fois, versions majeures ignorées ; pour les images Docker, versions mineures aussi
(`python:3.12` → `3.15`). Une version majeure, ou de Python et de Node, se décide à la main, dans une PR dédiée. Les
failles connues restent signalées à chaque PR par la tâche CI `audit` (`pip-audit`, `npm audit`).

## D-32 — Transparence IA : mention selon la relecture, pas d'auto-présentation dans le texte

*17 novembre 2026 · Adoptée par le responsable du projet ; formulations à faire valider par DATUM et le DPO.*

**Contexte.** L'agent se présentait comme une IA dans le texte (« je suis l'assistant virtuel », « je suis une
intelligence artificielle et… »), en plus de la mention IA ajoutée en pied de chaque email. En production, chaque
message est relu et validé par un conseiller (D-16) : la phrase dans le texte était redondante, maladroite et
inexacte quand c'est un conseiller qui envoie.

**Décision.**
- Dans le texte, l'agent écrit au nom de DATUM Academy, ne se présente pas comme une IA de lui-même, ne se fait
  jamais passer pour un humain (ni prénom, ni « je suis conseiller ») et répond franchement s'il est interrogé.
- La mention IA reste obligatoire sous tout email rédigé par l'agent (AI Act, art. 50), avec deux formulations
  réglables dans Paramètres → Emails : « Message préparé avec l'aide d'un assistant IA et relu par un conseiller
  de DATUM Academy. » pour un brouillon validé ; « Ce message a été rédigé par un assistant virtuel (IA) de
  DATUM Academy. » pour un message parti sans relecture (mode automatique). Aucune des deux ne peut être vidée.
- Un message écrit à la main par un conseiller ne porte aucune mention, comme avant.

**Écarté pour l'instant.** Supprimer la mention des messages validés : l'exception de l'article 50 pour un contenu
relu sous responsabilité éditoriale vise les textes publiés pour informer le public, pas une conversation
commerciale, et une validation rapide (par lot) n'est pas une relecture éditoriale. À rouvrir seulement sur avis
écrit du DPO.

## D-33 — Technique de vente de l'agent : grille de qualification et entonnoir

*17 novembre 2026 · Adoptée par le responsable du projet ; grille et prérequis à confirmer par DATUM.*

**Contexte.** L'évaluation de conversations du 17/11 et l'étude des méthodes commerciales (CHAMP, SPIN,
questionnement en entonnoir, SONCAS, profil progressif) montrent un agent qui comprend et décide bien, mais
qualifie peu : deux informations seulement par programme, messages qui déroulent toute la fiche, conseiller
proposé à chaque message, avis d'admission (« votre profil correspond aux conditions »), question de
qualification toujours fermée, rendez-vous rarement proposé de lui-même.

**Décision.**
- **Grille de qualification**, recueillie une question à la fois, dans l'ordre de l'entonnoir : projet
  (question ouverte), niveau d'études ou situation professionnelle, rentrée visée, ville ou format (sur place,
  à distance) ; pour les entreprises, besoin et échéance. L'agent ne demande ni l'entreprise d'alternance ni le
  besoin de financement.
- **Façon de poser les questions** : ouverte sur le projet, alternative sur l'échéance et le format ; courte
  reformulation de ce que le prospect vient de dire ; messages de 80 mots au plus qui répondent à la question
  posée ; aucun avis d'admission ; pas d'offre de conseiller spontanée.
- **Rendez-vous** : quand la grille est complète et que le prospect pose une question qui annonce une décision
  (admission, rentrée, candidature), l'agent répond puis propose de vrais créneaux dans le même message, une
  seule fois. Sans agenda, la réponse part seule. Le seuil de score (D-27) reste une seconde voie.
- **« Je parle à un robot ? »** : une question sur l'interlocuteur, à laquelle l'agent répond franchement
  (D-32), pas une demande de conseiller, sauf demande explicite d'un humain.
- Messages écrits par le code (créneaux, confirmation) : « Bonjour » seulement au premier message de l'agent.
- **Prérequis**, pour orienter et pour le score, jamais pour annoncer une admission : Bachelor eBIHAR dès le Bac ;
  Master eBIHAR en M1 dès un Bac+3, en M2 dès un M1 ; Les Compagnons pour les personnes en poste, sans diplôme
  exigé. Si le profil correspond mieux à un autre programme, l'agent le suggère en une phrase, sans insister.
  Ces deux points (orientation, score fondé sur les prérequis) font l'objet d'une PR suivante.

**Mesure.** `eval-conversations` (profil lu, rendez-vous proposé à temps, types de questions, reformulations,
offres répétées, avis d'admission), avant et après.

## D-34 — Finitions de la technique de vente : promesse tenue, question non reposée

*17 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** L'évaluation de conversations après D-33 confirme les progrès (questions ouvertes et alternatives,
messages deux fois plus courts, rendez-vous proposé à temps, plus d'offre de conseiller spontanée) mais montre
trois défauts : le modèle écrit « je préfère laisser un conseiller vous apporter cette précision » sans le signal
`[CONSEILLER]`, si bien que personne n'est prévenu (la consigne l'y invitait) ; la question de qualification
restée sans réponse revient à chaque message (trois fois de suite) ; un avis d'admission adouci passe encore
(« ce qui correspond au profil recherché »).

**Décision.**
- Un renvoi vers un conseiller écrit en toutes lettres (« laisser un conseiller… », « un conseiller vous
  précisera… », « je n'ai pas cette information ») vaut le signal : le message n'est pas envoyé et la question
  est transférée (`question_hors_base`). Exceptions : quand des créneaux suivent la réponse dans le même message,
  et en réponse à « je parle à un robot ? ». La consigne du modèle ne l'invite plus à écrire cette phrase.
- Quand le dernier message de l'agent posait une question et que le prospect répond par une autre question,
  sans rien dire de nouveau sur lui, l'agent répond sans poser de question ; la grille reprend au message
  suivant.
- La consigne interdit aussi « correspond au profil recherché » et « adapté », et de rapprocher les conditions
  citées du parcours du prospect.

**Mesure.** `eval-conversations` : nouvel indicateur « questions reposées » (objectif 0), avis d'admission
élargi à la formule adoucie, transferts manqués.

## D-35 — Page Évaluation : lancer, suivre et comparer les évaluations depuis l'application

*17 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Les trois évaluations (cas un par un, conversations, base de connaissances) se lancent en ligne de
commande et produisent des fichiers à copier hors du conteneur ; la comparaison avant/après se fait à la main. Pour
le suivi du projet et le mémoire, il faut un historique lisible et des comparaisons directes.

**Décision.**
- Une page **Évaluation**, sur le modèle du Simulateur : outil de recette, **réservée aux administrateurs** (un
  passage avec le vrai modèle consomme du quota), **refusée en production** par l'API elle-même.
- Un passage joue les mêmes fonctions que la ligne de commande (mêmes chiffres), en tâche de fond dans l'API,
  **un seul à la fois**, annulable (les résultats déjà obtenus sont gardés). Tous les réglages de la ligne de
  commande sont proposés : suite, faux ou vrai modèle, recherche lexicale ou réelle, pause, cas ou conversations
  choisis, catégories, variante d'ablation, prix par million de jetons, seuil de recherche essayé, nettoyage.
- Les passages sont gardés dans MongoDB (`eval_runs`) avec le rapport complet (échanges compris) et des
  **indicateurs normalisés** (valeur, affichage, sens du progrès), identiques pour un passage lancé depuis la
  page et pour un rapport `--json` **importé** : l'historique part de la première mesure.
- Seules des données fictives (`@demo.example.com`) sont créées ; elles sont supprimées à la fin si demandé.

**Suite.** L'interface (partie 1b), puis les prospects simulés par un second modèle (partie 2), branchés sur la
même page comme une suite supplémentaire, entièrement réglable.


## D-36 — Démonstration eBIHAR jumelle de la campagne

*18 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Les efforts portent sur la campagne eBIHAR à venir. Ses documents officiels restent hors de Git
(D-28), mais les tests du dépôt jouaient un eBIHAR fictif très différent (alternance, rentrée et candidatures à date
fixe, tarifs réservés au conseiller) : ils n'exerçaient pas les réflexes que la campagne demande.

**Décision.**
- La fiche eBIHAR de démonstration est **jumelle** des vrais documents : mêmes sujets et même forme (master en ligne,
  accès selon le diplôme, rentrée et date limite d'inscription, coût et tarif réduit pour les salariés d'un
  partenaire, certifications, examens surveillés), **valeurs inventées** (10 mois, 6200 euros, novembre, partenaire
  « Nuvola Systems »…), et **mêmes manques** (financement, CPF, paiement en plusieurs fois, admission avec une
  licence) : l'agent doit y répondre ou passer la main exactement comme sur la vraie campagne.
- Le prix est donné quand le prospect le demande et que la base le contient ; la FAQ de démonstration ne renvoie
  plus les tarifs au conseiller.
- Les cas et conversations eBIHAR du dépôt suivent la même grille que le jeu de cas local de la campagne ; la mesure
  de la campagne elle-même se fait sur les vrais documents avec ce jeu local (`--cas`).
- Les vrais faits ne passent jamais dans la démonstration (D-28).

**Conséquences.** Les mesures faites sur l'ancienne démonstration ne sont plus comparables aux nouvelles : une
nouvelle mesure de référence est faite avant toute modification de l'agent. Les démonstrations Les Compagnons et
Master en alternance sont revues avec la liste des programmes.

## D-37 — Agent adapté à la campagne eBIHAR (master en ligne)

*19 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Mesure de la campagne eBIHAR sur les vrais documents (jeu de cas local, `--cas`, modèle
`gemini-3.5-flash-lite` seul) : après import des fiches, 27 cas sur 29 et 5 conversations sur 7 conformes, aucun
chiffre inventé envoyé. Écarts restants : transferts inutiles quand une fiche donne plusieurs cas (durée selon le
diplôme) ou un tarif indicatif, niveau d'études redemandé à un prospect qui avait donné son diplôme, esquive ou
contenu de programme déduit de la seule liste des formations, « gratuites » refusé quand la source dit « gratuit ».

**Décision.**
- **Grille eBIHAR** : projet, diplôme, situation actuelle (en études ou en poste), rentrée visée. eBIHAR se suit
  en ligne : la question sur le lieu ou le format est retirée.
- **Liste des programmes** : seule la ligne eBIHAR change (« Master of Science en ligne en intelligence
  artificielle et big data, pour les étudiants ») ; Les Compagnons et le Master en alternance restent tels quels
  jusqu'à confirmation par DATUM.
- **Réponse selon les cas** : quand les extraits donnent plusieurs cas ou une information indicative, l'agent
  répond avec le cas du prospect ou cite les cas, au lieu de signaler une question sans réponse.
- **Pas de contenu déduit de la liste des formations** : sans extrait, l'agent ne décrit ni cours ni matières ;
  une question sur le contenu n'est pas une demande de catalogue.
- **Profil connu** : les informations déjà données sont rappelées au modèle comme à ne jamais redemander, même
  sous une autre forme.
- **Garde-fou** : un terme qui engage l'école est sourcé si sa forme de base figure dans les sources
  (« gratuites » par « gratuit ») ; sans source, il reste bloqué.

**Mesure.** Même jeu de cas local et même modèle qu'avant ce changement ; démonstration jumelle (D-36) pour la
non-régression.

## D-38 — Premier contact selon le canal : objet d'email et longueur

*19 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Le premier contact était écrit de la même façon quel que soit le canal, et chaque email de
prospection partait avec l'objet fixe « DATUM Academy ». Un email de prospection et un message de messagerie
n'ont ni la même longueur ni la même forme ; l'objet décide de l'ouverture de l'email.

**Décision.**
- **Consigne de canal** donnée au modèle : email de premier contact avec une ligne « Objet : … » (10 mots au
  plus, personnalisé), une accroche liée à ce que l'on sait du prospect, puis une question, en 120 à 180 mots ;
  réponse par email en 80 mots au plus ; messagerie (Messenger, Instagram, LinkedIn…) en 2 ou 3 phrases,
  50 mots au plus, sans objet. Un canal inconnu est traité comme une messagerie.
- **Objet écrit par l'agent** : la ligne « Objet : » est séparée du message, nettoyée et bornée, vérifiée par le
  garde-fou avec le message (NF-10), puis utilisée à l'envoi ; sans objet, l'objet de secours « DATUM Academy ».
  Une campagne pourra imposer son propre objet (PR des ressources de campagne).
- **Personnalisation** : l'accroche s'appuie sur le profil et la source du contact ; si l'on ne sait rien, le
  message reste général, sans rien supposer.
- **Mesure** : les cas indiquent leur canal ; l'évaluation contrôle l'objet attendu et la longueur
  (indicateur « Forme selon le canal »).

**Suite.** Ressources de campagne (fichiers et liens validés, garde-fou des liens), puis design de l'email DATUM et
pièces jointes.

## D-39 — Ressources de campagne : liens validés et objet imposé

*19 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Un email de prospection contient souvent un lien (inscription, programme, webinaire). Rien
n'empêchait le modèle d'inventer une adresse, et chaque campagne doit pouvoir fixer ce qu'elle partage.

**Décision.**
- Chaque campagne porte ses **liens validés** (nom, adresse en https, quand le proposer ; 20 au plus) et un
  **objet imposé** facultatif pour le premier email (« {prénom} » remplacé par le prénom), réglés par
  l'administrateur dans Réglages → « Pour l'agent ».
- L'agent reçoit ces liens avec la consigne de n'en proposer un que s'il répond au besoin du prospect, en
  recopiant l'adresse exacte ; il choisit lui-même, et en mode assisté le conseiller voit le lien dans le
  brouillon.
- **Garde-fou** : un lien qui ne figure ni dans les liens de la campagne ni dans les sources validées est traité
  comme une information non sourcée (nouvel essai plus strict, puis transfert) : jamais envoyé.
- L'objet imposé remplace celui de l'agent ; sans objet imposé, l'objet de l'agent (D-38), sinon l'objet de
  secours.

**Suite.** Fichiers joints (brochure…) avec le design de l'email DATUM, dans la PR suivante.

## D-40 — Design des emails de l'école (modèle DATUM)

*20 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Les emails de l'agent avaient une mise en page simple (nom, liseré). DATUM a un modèle d'email :
bandeau sombre avec le logo et une phrase d'accroche, corps clair, signature de l'équipe avec contact, adresse et
liens des réseaux.

**Décision.**
- **Gabarit dans le code**, sur ce modèle : bandeau (image https de l'école si renseignée, sinon bandeau dessiné
  aux couleurs de l'école avec le nom ou le logo et la phrase d'accroche, lisible sans images), corps, signature
  de l'école (équipe, établissement, email de contact, adresse, liens « Libellé | https://… »), puis mention IA et
  désinscription. Le texte brut reprend la signature et les liens.
- **Contenu dans Paramètres → Emails** (base de données, hors Git, D-28) ; l'aperçu de Paramètres le montre avec
  les valeurs saisies.
- Sécurité inchangée : tout texte est échappé, seules les adresses https et un email de contact valide sont
  repris, la couleur est validée.

**Suite.** Image du bandeau intégrée à l'email (sans hébergement) et fichiers joints de campagne (PR suivante).

## D-41 — Bandeau chargé dans Paramètres et intégré à l'email

*20 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Le bandeau de l'école est une image. Une image hébergée (D-40) demande une adresse https publique,
et beaucoup de messageries bloquent les images distantes par défaut. L'école n'a pas forcément d'hébergement.

**Décision.**
- **Chargement dans Paramètres → Emails** : PNG ou JPEG, 400 ko au plus, vérifié sur son contenu (pas seulement
  l'extension). Gardé en base de données (hors Git, D-28), remplaçable et retirable.
- **Intégré à chaque email** comme image liée au message (`multipart/related`, `cid:`) : rien à héberger, et
  l'image s'affiche sans téléchargement distant dans la plupart des messageries.
- Ordre de priorité du bandeau : image chargée, sinon image https, sinon bandeau dessiné (D-40).
- L'aperçu de Paramètres montre l'email avec le bandeau chargé. Seules les sources `cid:` et les images PNG/JPEG
  intégrées sont acceptées ; toute autre source est ignorée.

**Suite.** Fichiers joints de campagne (brochure), joints par l'agent selon le besoin et visibles dans les
brouillons (PR suivante).

## D-42 — Documents de campagne joints par l'agent

*20 novembre 2026 · Adoptée par le responsable du projet.*

**Contexte.** Le premier email de prospection doit pouvoir porter la brochure du programme. Les ressources se
règlent par campagne (D-39), et l'agent décide quand les utiliser.

**Décision.**
- **Documents par campagne**, chargés dans l'onglet Réglages de la campagne (administrateur) : PDF, PNG ou JPEG,
  vérifiés sur leur contenu, 4 Mo au plus (sous la taille maximale d'une requête), 5 documents au plus, un nom
  unique pour l'agent et « quand le joindre ». Gardés en base de données (hors Git, D-28) ; chacun peut les
  télécharger pour les relire.
- **L'agent choisit** : sur l'email seulement, il reçoit la liste des documents et en joint un (deux au plus)
  quand il répond au besoin du prospect, par une ligne « Pièce jointe : <nom exact> » retirée du message. Un nom
  inconnu n'est jamais joint. Sur la messagerie, aucune pièce jointe.
- **Garde-fou** : un message qui annonce un document (« ci-joint », « en pièce jointe ») sans document joint est
  refusé comme une information non sourcée (nouvel essai plus strict, puis transfert au conseiller).
- **Visible avant validation** : en mode assisté, le brouillon montre la pièce jointe et permet de la relire ; le
  fil de la conversation l'indique sous le message.
- **À l'envoi**, le document est rechargé et joint à l'email. S'il a été retiré de la campagne entre-temps, le
  message est bloqué (il l'annonce peut-être) au lieu de partir sans lui.

**Suite.** Mesurer le premier contact avec la brochure ; retirer une pièce jointe depuis le brouillon si le besoin
apparaît.

## D-43 — Recherche documentaire avec le contexte du prospect

**Contexte.** La recherche (RAG) n'utilisait que le dernier message du prospect. Une question de suivi très courte
(« et le prix ? ») n'a pas de sens seule : rien n'était trouvé et l'agent transférait au conseiller à tort.

**Décision.**
- Quand le prospect pose une question de moins de six mots, la requête de recherche est complétée par ses deux
  messages précédents. Une question plus longue est cherchée seule.
- Sans appel supplémentaire au modèle : règle déterministe (`policy.retrieval_query`), donc sans coût ni latence en plus.
- Seuls les messages du prospect sont ajoutés : ce que l'agent a écrit n'est pas une source. Le seuil de pertinence et
  les garde-fous (D-34, NF-10) ne changent pas.

**Suite.** Mesurer l'effet avec `eval-conversations` sur des questions de suivi ; une réécriture de la requête par le
modèle reste possible si la règle ne suffit pas.

## D-44 — Prospects simulés par un second modèle (`eval-simulation`)

**Contexte.** `eval-conversations` rejoue des messages écrits d'avance : le prospect dit toujours la même chose et la
mesure ne montre ni la variation du modèle ni l'imprévu (limite écrite dans le mémoire : un passage par mesure, des
messages de prospect écrits d'avance). D-35 prévoyait ces prospects simulés comme suite de l'évaluation.

**Décision.**
- Un second modèle joue le prospect à partir d'un profil (objectif, style, ce qu'il sait de lui, messages au plus),
  six profils au départ ; il met fin à la conversation par `[FIN]` ; plafond de 12 messages.
- Les mesures sont celles de `eval-conversations` (mêmes fonctions, mêmes rapports) : les chiffres restent comparables.
  Plusieurs passages par profil (`--passes`) pour mesurer la variation.
- Le prospect simulé ne connaît pas la formation : il ne peut ni inventer ni affirmer un fait (NF-10) ; seul l'agent
  répond, avec ses sources.
- Hors ligne, le prospect rejoue un script et l'agent utilise le faux modèle (tests et CI sans réseau). Données
  fictives uniquement (`evalsim.*@demo.example.com`), outil refusé en production.
- Même modèle pour l'agent et le prospect pour l'instant ; choisir un modèle différent pour le prospect reste possible.

**Suite.** Afficher la suite dans la page Évaluation (indicateurs normalisés, comparaison des passages) ; mesurer
l'agent corrigé avec plusieurs passages par profil.

## D-45 — Prospects simulés dans la page Évaluation

**Contexte.** `eval-simulation` (D-44) n'existait qu'en ligne de commande ; D-35 prévoyait de la brancher sur la page
Évaluation « comme une suite supplémentaire ».

**Décision.**
- Une quatrième suite, **Prospects simulés**, avec les mêmes passages, le même historique, la même comparaison et la
  même évolution que les autres. Ses indicateurs sont ceux des conversations (mêmes mesures, D-44) : les passages
  restent comparables.
- Réglages : profils joués, passages par profil (1 à 5), faux ou vrai modèle, vraie recherche, pause, nettoyage.
  L'estimation de quota compte trois appels par message : lecture, rédaction, et le prospect simulé.
- Un rapport `--json` de `eval-simulation` s'importe comme une simulation (`meta.suite`), pas comme des conversations.
- Mêmes garde-fous que la page : administrateurs seulement, refusée en production, un seul passage à la fois,
  prospects fictifs `@demo.example.com`.

**Suite.** Mesurer l'agent avec plusieurs passages par profil ; un indicateur de variation entre passages, si la
comparaison des moyennes ne suffit pas.

## D-46 — Brochure fictive dans le parcours guidé du simulateur

**Contexte.** Les documents de campagne (D-42) étaient testés, mais le parcours guidé ne montrait pas la brochure :
le prospect fictif n'était rattaché à aucune campagne qui en porte une, et la boîte du prospect n'affichait pas les
pièces jointes.

**Décision.**
- Le parcours guidé utilise sa propre campagne « [DÉMO] Parcours guidé », qui porte une **brochure fictive**
  (PDF généré dans le code, aucun fichier réel : D-28). Les scénarios de recette et les évaluations gardent leur campagne,
  sans brochure : leurs mesures ne changent pas.
- Une sixième suggestion, « Pouvez-vous m'envoyer la brochure du programme ? », après la qualification.
- La vue du prospect (`/exchange`, `/report`) indique le nom du document joint, jamais son contenu ; la console l'affiche
  sous le message (« Pièce jointe : … »). Le texte du message ne porte plus la ligne « Pièce jointe : ».
- La remise à zéro de la démonstration supprime aussi les documents des campagnes de démonstration.

**Suite.** Mesurer, avec le vrai modèle, si l'agent joint la brochure à bon escient (seulement quand elle répond au besoin).

## D-47 — Rappel la veille du rendez-vous et invitation Google du prospect

**Contexte.** Après la réservation, le prospect ne recevait que le lien dans la réponse de l'agent : aucun rappel,
et l'événement Google était créé sans invité (`sendUpdates=none`).

**Décision** (responsable du projet, 25/11/2026).
- **Un seul rappel, environ 24 h avant**, sur la conversation ouverte du prospect. Texte écrit par le code (date,
  heure, fuseau, lien), sans contenu commercial : il part sans validation, même en mode assisté (comme l'accusé de
  transfert). Mêmes garde-fous que les relances : mode manuel, fenêtre d'envoi, désinscription, prospects fictifs.
  Pas de rappel pour un rendez-vous réservé moins de 24 h avant (la confirmation vient de partir).
- **Invitation Google** du prospect quand l'agenda est connecté par OAuth ; Google envoie l'invitation depuis
  l'agenda du conseiller. Le compte de service reste sans invité (délégation de domaine nécessaire).
- Rappels réclamés dans MongoDB (`appointment_reminders`) : pas de migration, pas de doublon entre instances.

**Suite.** Un second rappel (1 h avant) si les absences restent fréquentes ; synchroniser les annulations faites
dans Google pour ne pas rappeler un rendez-vous annulé hors d'IAGORA.

## D-48 — Relances prévues visibles, annulables et décalables

**Contexte.** L'agent programmait des relances (`follow_ups`) qu'aucun écran ne montrait en détail : seule une liste
de cinq, sans action, figurait sur Aujourd'hui. Un conseiller ne pouvait ni arrêter ni repousser une relance.

**Décision** (responsable du projet, 25/11/2026).
- « Prochaine relance : lundi 16 novembre à 10 h » sur la conversation et la fiche prospect ; liste complète,
  5 par 5, sur Aujourd'hui. L'heure montrée est celle du **départ prévu** (`expected_at`) : une relance programmée
  hors des heures d'envoi part à leur ouverture, et l'heure demandée est rappelée.
- **Annuler** arrête cette relance seulement : si l'agent écrit de nouveau au prospect, il pourra en programmer une
  autre. Le motif garde « annulée par <utilisateur> ».
- **Décaler** : 1 jour, 3 jours, une semaine, ou une date et une heure au choix (dans le futur, 90 jours au plus).
  Les garde-fous d'exécution restent appliqués à la nouvelle heure.
- Une relance déjà partie ou annulée entre l'affichage et le clic répond 409 : rien n'est prétendu arrêté.
- API : `GET /follow-ups`, `GET /prospects/{id}/follow-ups`, `POST /follow-ups/{id}/cancel`,
  `POST /follow-ups/{id}/reschedule`. Conseillers et administrateurs agissent, l'observateur consulte ; périmètre D-23.

**Suite.** « Ne plus relancer ce prospect » (réglage par prospect, migration) si le besoin apparaît.

## D-49 — Alertes du conseiller hors de la console (email immédiat + récapitulatif)

**Contexte.** Une escalade ou un prospect devenu chaud n'apparaissait que dans la console (À traiter, Aujourd'hui) :
un conseiller qui ne l'ouvrait pas l'apprenait tard.

**Décision** (responsable du projet, 25/11/2026) : **email immédiat pour les urgences, récapitulatif pour le reste.**
- **Urgent** (email dans les 5 minutes, à toute heure) : transfert pour situation sensible ou demande sur les données
  personnelles, transfert d'un prospect très chaud, prospect qui devient très chaud.
- **Récapitulatif** (un email par destinataire, jours ouvrés, à partir de 8 h par défaut, fuseau de l'agenda) : les autres
  transferts (lacune, incident, inscription, demande de conseiller…) et les prospects devenus chauds, **encore
  d'actualité** : un transfert déjà repris ou un prospect redescendu n'y figure plus.
- **Destinataires** : le conseiller affecté au prospect, à défaut le responsable de la campagne, à défaut les
  administrateurs. Le conseiller qui a lui-même relevé le score n'est pas prévenu de son geste.
- **Désabonnement** : chacun coupe ses alertes dans Mon compte ; l'administrateur les coupe pour tous dans Paramètres
  (Agent et relances), où se règlent aussi l'heure du récapitulatif et l'adresse de la console (liens).
- **Contenu** écrit par le code : motif, prénom et initiale, campagne, niveau, lien vers la fiche. Jamais le message
  du prospect ni le résumé du modèle. Rien pour un prospect fictif (`@demo.example.com`) ; le bac à sable email
  s'applique aussi aux conseillers.
- **Fonctionnement** : la boucle des relances repère les transferts et les variations du score total qui franchissent
  un seuil, et enregistre chaque alerte une fois (`advisor_alerts`, identifiant unique). Rien d'antérieur à la première
  activation n'est envoyé. Envoi par la boîte email de l'agent, seulement si son envoi est activé ; sinon les alertes
  attendent, 3 jours au plus. Elles sont effacées avec la fiche du prospect (droit à l'effacement).
- Un prospect qui atteint « chaud » ou « très chaud » n'est signalé qu'une fois par niveau et par campagne.

**Suite.** Autres canaux (Slack, Teams, SMS) si le besoin apparaît.

## D-50 — Apprendre des questions sans réponse

**Contexte.** Une question absente de la base est transférée au conseiller (`question_hors_base`), qui répond au
prospect ; mais la réponse n'était pas réutilisée : la même question repartait en transfert au prospect suivant.

**Décision** (responsable du projet, 25/11/2026).
- Sur la demande « Réponses à compléter », **Ajouter à la base** : le conseiller propose la question (reformulée) et
  la réponse, pré-remplies depuis la conversation, avec le programme du prospect.
- **Validation par un administrateur** obligatoire (correction possible, ou refus avec motif) ; un administrateur
  qui ajoute la réponse lui-même la valide en même temps.
- **Une FAQ par programme** : la réponse validée devient une section du document « Questions des prospects » de son
  programme, ou du document commun. Même intitulé : la section est remplacée.
- La fiche de transfert porte désormais le programme (`target_code`) du prospect.

**Suite.** Regrouper les questions proches avant de proposer (plusieurs prospects, même lacune) ; montrer combien de
transferts une réponse a évités.


## D-51 — Autonomie de l'agent par campagne et par type de message

**Contexte.** L'agent n'avait qu'un réglage global (assisté, automatique ou arrêté) : impossible de laisser partir
seules les relances d'une campagne rodée tout en relisant chaque premier contact d'une campagne nouvelle, ou d'arrêter
l'agent sur une seule campagne sensible.

**Décision** (responsable du projet, 25/11/2026).
- Sur chaque campagne (onglet Réglages, administrateurs), un réglage pour **les premiers contacts, les réponses et les
  relances** : réglage général (défaut), à valider, automatique, ou arrêté sur cette campagne.
- **L'arrêt d'urgence général prime toujours** ; les réglages de campagne sont gardés et s'appliquent à la reprise.
- **Le mode automatique reste refusé en production** pendant le pilote (D-16), même réglé sur une campagne : il y
  retombe sur « à valider » et n'est pas proposé à l'écran.
- La campagne d'un message est celle du dernier rattachement du prospect. Les textes fixes (accusé de transfert,
  rappel de rendez-vous) ne suivent que le réglage général.
- Campagne arrêtée : les réponses attendent dans la file (« En attente : l'agent est arrêté sur la campagne »), les
  relances restent programmées, les emails déjà validés restent en attente ; tout repart à la reprise. Une campagne
  repassée en validation remet en brouillon ses anciens messages automatiques non envoyés.
- Stockage : collection MongoDB `campaign_agent_modes` (pas de migration). API `GET/PUT /campaigns/{id}/agent-modes`.

**Suite.** Afficher le réglage de chaque campagne sur l'écran Agent ; un réglage par source si le besoin apparaît.

## D-52 — Fiche de campagne donnée à l'agent

**Contexte.** Une campagne ne portait aucune information propre : l'agent ne recevait que son nom, ses liens et la
liste de ses documents, et ne citait que la base de connaissances, filtrée par programme. Deux campagnes sur le même
programme (rentrée de janvier, webinaire de mars) faisaient écrire la même chose, sans date limite ni offre.

**Décision** (responsable du projet, 25/11/2026 : « fiche campagne dans le prompt », plutôt que des documents de base
de connaissances par campagne).
- Sur chaque campagne (onglet Réglages, administrateurs), une **fiche** de quatre champs : offre et message clé
  (800 caractères), dates importantes (600), conditions particulières (800), à ne pas dire (600).
- Offre, dates et conditions sont **des faits validés** : donnés à l'agent à chaque message, ils **l'emportent sur la
  base de connaissances** en cas de désaccord et justifient un prix, une date ou une condition au contrôle après coup
  (NF-10). « À ne pas dire » est une consigne, jamais une source.
- Une question sans extrait de la base n'est plus transférée d'office quand la fiche contient des faits **et que la
  question en relève** (date, prix, frais, places, conditions, inscription, ou un mot de la fiche) : le modèle répond
  avec la fiche ou signale lui-même la question sans réponse. Toute autre question sans extrait (logement, débouchés…)
  reste transférée par le code (correctif de l'audit I3, 26/11/2026).
- **Après la date de fin de la campagne**, la fiche n'est plus donnée à l'agent. Le jour de fin est inclus, en heure de
  Paris (correctif de l'audit I2, 26/11/2026). La date du jour lui est donnée pour ne
  jamais présenter une date passée comme à venir.
- Stockage : colonne JSON `campaigns.brief` (migration 0018), champ `brief` de `PATCH /campaigns/{id}`.

**Suite.** Des documents de base de connaissances rattachés à une campagne, si une campagne a besoin de contenus longs
(règlement, programme d'un événement).

## D-53 — Consignes maison modifiables par l'administrateur

**Contexte.** Le ton et les règles de style de l'agent étaient écrits dans le code (`prompts.RULES`) : changer une
formule ou bannir une expression demandait un développeur. Les motifs de refus des brouillons étaient seulement
comptés dans Pilotage, sans moyen d'en faire une règle.

**Décision** (responsable du projet, 25/11/2026 : « Style + formules interdites »).
- Dans Paramètres, section **Consignes maison** (administrateurs) : un texte libre (ton, règles de style, formules à
  privilégier, une consigne par ligne, 2 000 caractères) et une liste d'**expressions interdites** (30 au plus,
  80 caractères chacune).
- Les consignes sont données à l'agent **après ses règles absolues**, qui priment toujours : vouvoiement, une question
  au plus, pas de rendez-vous proposé par le modèle, transparence sur l'IA, faits seulement tirés des sources. Elles
  ne sont **jamais une source** : un prix ou une date écrit dans les consignes ne justifie rien au contrôle NF-10.
- Les expressions interdites sont **vérifiées par le code** dans chaque message rédigé (sans accents, majuscules ni
  différence d'apostrophe, en mots entiers) : un nouvel essai est demandé, puis le message est transféré au conseiller
  (`reponse_non_verifiable`) si l'expression revient. Elles s'appliquent aussi aux régénérations avec consigne.
- Chaque enregistrement crée une **version** numérotée (les 20 dernières sont gardées, `house_rules_history`) ; la
  version utilisée est enregistrée dans la trace de chaque exécution (`house_rules_version`, 0 : aucune). L'écran
  affiche les motifs de refus des 30 derniers jours pour aider à écrire les consignes.
- Stockage : document `house_rules` de la collection Mongo `settings` (pas de migration) ; API
  `GET/PUT /settings/house-rules` et `GET /settings/house-rules/history`.

## D-54 — L'activité de l'agent visible sur tous les écrans

**Contexte.** Le journal en direct de l'agent n'était visible que dans une conversation ouverte, la liste des
conversations et la page Agent. Ailleurs, le conseiller ne savait pas que l'agent travaillait, ni qu'un brouillon
venait d'arriver : le compteur « à traiter » n'était relu qu'au changement d'écran.

**Décision** (responsable du projet, 01/12/2026 : « fais les trois dans une PR »).
- Barre du haut : indicateur « L’agent travaille sur N conversations » (traitement en cours, en file, nouvel essai,
  regroupement des emails), lien vers la page Agent ; masqué quand rien n'est en cours. Il s'appuie sur
  `GET /agent/activity` existant (périmètre de l'utilisateur), relu toutes les 3 s pendant un traitement, 15 s sinon.
- Message dans la console quand la file « À traiter » grandit, avec un bouton vers la file. Le compteur est relu à la
  fin d'un traitement (une conversation qui sort de la liste) et toutes les 30 s, onglet visible seulement.
- Lien « Pourquoi ce choix ? » depuis l'étape « Choix de la suite » du journal, et lien vers « Décisions de
  l'agent » à la fin d'un traitement.
- Aucun changement du serveur ni de l'API ; relecture périodique conservée (pas de canal poussé) à cette échelle.

## D-55 — Bulle de l'agent et retours visuels

**Contexte.** Après D-54, une action longue (régénérer un brouillon, lancer l'agent, importer, enregistrer) ne
montrait qu'un bouton grisé ; une régénération annonçait « reviendra dans la file » alors que la nouvelle version était
déjà prête ; l'état d'envoi d'un message validé ne bougeait qu'avec « Actualiser ».

**Décision** (responsable du projet, 01/12/2026, après un inventaire des parcours).
- **Bulle de l'agent** en bas à gauche, sur toutes les pages, seulement quand l'agent agit ; elle **remplace**
  l'indicateur de la barre du haut de D-54. Trois points « l'agent écrit », « Terminé » quelques secondes, panneau
  avec chaque conversation et son étape.
- **Régénération visible** : brouillon estompé et étape en direct pendant la réécriture ; la nouvelle version s'ouvre
  dans la file, marquée et surlignée ; si l'agent passe la main, le message le dit.
- **Indicateur dans les boutons** (`Btn pending`) pour les actions principales qui attendent le serveur.
- **Envoi suivi** : dans « Traités », relecture toutes les 3 s tant que l'envoi n'est pas fini, coche à « Envoyée ».
- **Surlignage** d'un élément arrivé dans « À traiter » ou d'une conversation nouvelle ou mise à jour.
- Règle 9 élargie en conséquence (une seconde au plus, rien de décoratif, tout coupé quand l'utilisateur demande
  moins de mouvement). À suivre : tâches de fond (relève, envoi, relances) dans la bulle, côté serveur.

## D-56 — Tâches de fond dans la bulle de l'agent

**Contexte.** La bulle (D-55) ne montrait que les traitements de l'agent par conversation. La relève de la boîte
email, l'envoi des messages validés et les relances programmées tournaient sans trace visible : un conseiller ne
savait ni quand la boîte avait été relevée, ni qu'un envoi était en cours.

**Décision** (responsable du projet, 01/12/2026 : « fais la PR 2 pour les tâches de fond »).
- Chaque passage écrit son état dans la collection Mongo `background_activity` (un document par tâche : `email`,
  `follow_ups`) au début et à la fin, en best effort : une écriture ratée n'arrête jamais la tâche ; un passage
  interrompu n'est plus montré en cours après 5 minutes.
- `GET /agent/background`, pour tous les rôles : phase de la boîte (réception, envoi), dernier et prochain passage,
  échec du dernier passage (sans détail), messages validés en attente ou en cours d'envoi, relances en cours.
  Nombres seulement, sans nom, destinataire ni contenu. **Périmètre** (responsable du projet : « le conseiller ne
  verra que les siens ») : les messages en attente et les relances en cours d'un conseiller ne comptent que ses
  prospects (SEC-006) ; l'administrateur et l'observateur voient toute l'équipe, comme ailleurs. La boîte email,
  celle de l'école, reste commune (relève, prochain passage, échec sans détail) ; le détail d'un échec reste dans
  Intégrations (administrateur).
- Bulle : visible pendant un envoi, des relances ou après un échec de la boîte ; section « Tâches de fond » dans
  le panneau. Pas de migration (MongoDB).

## D-57 — Retours visuels, suite : Simulateur, premiers contacts, derniers boutons

**Contexte.** Fin de l'inventaire des retours visuels (D-55) : trois points restaient sans retour pendant l'attente.

**Décision** (responsable du projet, 01/12/2026).
- **Simulateur** (libre et guidé) : bulle « L’agent écrit » avec les trois points et l'étape en direct dans le fil,
  le temps que l'agent rédige (`AgentTyping`).
- **Premiers contacts** : progression lue sur `in_progress` (déjà fourni par `GET /campaigns/{id}/first-contacts`),
  relue toutes les 3 s pendant la préparation ; barre et compte « N / M préparés » pour un lot lancé depuis l'écran,
  puis « prêts dans À traiter » et relecture de la file. Aucun changement du serveur.
- **Indicateur d'attente** (`Btn pending`) sur les actions principales restantes : réglages et fiche de campagne,
  création de campagne et de source, documents, équipe, envoi dans une conversation et dans le Simulateur,
  connexion de l'agenda et de Zoom, test du modèle, aperçu des emails, étape et inscription d'un prospect. Un bouton
  dont l'état « occupé » est partagé avec d'autres actions ne tourne que pour la sienne.

## D-58 — Consommation et coût du modèle

**Contexte.** Chaque exécution de l'agent garde ses appels au modèle (`llm_calls`, AUDIT-AI-004), mais sans écran qui
les additionne ni prix : impossible de dire combien coûte l'agent. L'analyse du message (sortie structurée) ne
remontait pas ses jetons.

**Décision** (responsable du projet, 01/12/2026 : « pouvoir savoir combien l'agent coûte » ; résumé sur la page
Agent et détail dans Analyses ; prix saisis dans Paramètres).
- Jetons de l'analyse du message récupérés (`with_structured_output(include_raw=True)`, réponse brute) ; une erreur
  d'analyse est levée comme avant.
- `GET /analytics/llm-usage?days=7|30|90` (administrateur) : traitements, réponses rédigées, appels, échecs, appels
  sans jetons renvoyés, jetons en entrée et en sortie, par modèle et par jour, coût estimé et coût moyen par réponse.
  Prospects fictifs exclus.
- Prix : document `llm_prices` de la collection `settings`, `GET/PUT /settings/llm-prices` (administrateur), en euros
  par million de jetons. **Aucun tarif dans le code** : sans prix, « prix non renseigné » et total « — ».
- Hors périmètre : la recherche documentaire (embeddings, non mesurés par l'agent) et les outils
  d'évaluation, qui ne passent pas par les exécutions de l'agent. Pas de migration.

## D-59 — Agenda relu avant le rappel de la veille

**Contexte.** Le rappel de la veille (D-47) partait d'après le rendez-vous enregistré dans IAGORA. Un rendez-vous
annulé ou déplacé par le conseiller dans Google recevait quand même son rappel, à l'ancienne heure.

**Décision** (responsable du projet, 01/12/2026 : « commence par les annulations Google »).
- Avant chaque rappel, l'événement est relu dans l'agenda du conseiller (`GET` de l'événement, API officielle,
  lecture seule).
- Annulé (`status: cancelled`) ou supprimé (410) : pas de rappel, rendez-vous « annulé ».
- Déplacé : `start_at` et `end_at` suivent Google ; le rappel part la veille de la nouvelle heure.
- Panne de Google ou événement introuvable (404, souvent un autre compte connecté depuis) : rien n'est conclu, le
  rappel part comme avant, avec une note. On préfère un rappel de trop à un rendez-vous annulé à tort.
- Hors périmètre : pas de synchronisation continue des agendas (pas de notifications push Google) ; un rendez-vous
  avancé dans les 24 h depuis une date plus lointaine n'est pas repéré. Pas de migration.

## D-60 — Annuler et clôturer un rendez-vous depuis la console

**Contexte.** L'écran Rendez-vous ne faisait que lister. Pour annuler, le conseiller passait par Google, et IAGORA ne
l'apprenait qu'avant le rappel (D-59). Aucun rendez-vous passé n'était marqué « Réalisé » ou « Absent ».

**Décision** (responsable du projet, 02/12/2026).
- Droits : le conseiller du prospect (son périmètre, D-23) et l'administrateur ; l'observateur consulte.
- **Annuler** un rendez-vous à venir, avec un motif obligatoire gardé dans IAGORA : événement supprimé de l'agenda
  (Google prévient le prospect invité), réunion Zoom supprimée, et court message écrit par le code au prospect sur
  sa conversation, sans brouillon, comme le rappel (aucun prix, aucune condition : NF-10). Si l'agenda refuse, rien
  ne change (502) ; s'il n'est plus branché, l'annulation est enregistrée avec ce qui reste à faire à la main.
- **Clôturer** un rendez-vous commencé : « Réalisé » fait passer les parcours à « Rendez-vous réalisé » (étape
  justifiée, avec le nom du conseiller) ; « Absent » propose d'écrire au prospect pour fixer un autre rendez-vous.
- Un rendez-vous terminé encore « planifié » apparaît dans « À traiter » (« Rendez-vous à clôturer », priorité
  moyenne), avec les mêmes boutons.
- Motif, auteur et date sont gardés sur le rendez-vous (migration 0019). Une seconde décision est refusée (409).
- Hors périmètre : déplacer un rendez-vous (D-61).

## D-61 — Déplacer un rendez-vous depuis la console

**Contexte.** Après D-60, un rendez-vous à déplacer devait être annulé puis reproposé au prospect.

**Décision** (responsable du projet, 02/12/2026 : « nouveaux créneaux libres »).
- Mêmes droits que D-60. Seul un rendez-vous planifié et pas encore commencé se déplace.
- Les créneaux proposés sont ceux de l'agenda du conseiller, lus à l'ouverture de la fenêtre, jamais saisis à la
  main (NF-10). Le serveur revérifie le créneau choisi juste avant, sous le même verrou que la réservation.
- L'événement Google et la réunion Zoom changent d'heure, le lien reste le même ; un message écrit par le code donne
  la nouvelle heure au prospect ; le rappel de la veille repart pour la nouvelle heure.
- Si Google refuse, rien ne change ; si Zoom refuse, la réunion est signalée à déplacer à la main.
- La trace « Déplacé » (note, auteur, date) reprend les colonnes de la migration 0019 : pas de nouvelle migration.

## D-62 — Menu en six groupes

**Contexte.** Le menu comptait quatre groupes. Campagnes, où le conseiller travaille (import, premiers contacts,
documents), était rangée dans « Pilotage » avec les chiffres ; le Simulateur et l'Évaluation, outils de test, étaient
mêlés à l'administration.

**Décision** (responsable du projet, 02/12/2026).
- Six groupes, du quotidien au réglage : Travail (Aujourd’hui, À traiter, Conversations, Rendez-vous), Prospection
  (Prospects, Campagnes), Agent (Agent, Base de connaissances), Pilotage (Tableau de bord, Analyses), Administration
  (Équipe, Intégrations, Paramètres), Outils de test (Simulateur, Évaluation).
- « Intelligence » devient « Agent », le mot employé partout dans la console (règle 39).
- Les outils de test restent visibles quand le simulateur est activé, dans leur propre groupe en fin de menu.
- Tableau de bord et Analyses restent deux pages.

## D-63 — Onglet « Agent » et carte « Prête pour l’agent » sur la campagne

**Contexte.** L'onglet Réglages d'une campagne empilait six blocs (responsable, programmes, fiche, autonomie, objet et
liens, documents), chacun avec son bouton. L'assistant de création s'arrêtait aux sources : rien n'indiquait ensuite
que la fiche, les liens et les documents restaient à remplir, et une campagne pouvait tourner sans contexte pour
l'agent. Enregistrer la fiche ou les liens affichait aussi « Programmes enregistrés ».

**Décision** (responsable du projet, 02/12/2026).
- Nouvel onglet **Agent** entre Sources et Réglages : fiche, autonomie, objet et liens validés, documents. Réglages
  garde le responsable et les programmes. Les liens directs `?tab=settings` restent valables.
- Carte **« Prête pour l’agent »** en tête de la vue d’ensemble : programmes, responsable, sources, fiche (au moins
  une rubrique citable sur trois) et liens validés ; les documents sont affichés mais facultatifs. Chaque point
  manquant ouvre l'onglet où le compléter. C'est là qu'on arrive après la création.
- Chaque enregistrement est confirmé par un Toast qui nomme ce qui a été enregistré.
- Pas de changement côté serveur.

## D-64 — Trois catégories à la place de « Agent et relances » dans Paramètres

**Contexte.** La catégorie « Agent et relances » mêlait des réglages sans rapport : réponse automatique, fenêtre et
nombre de relances, alertes des conseillers, adresse de la console, seuils de décision et termes qui engagent
l'école.

**Décision** (responsable du projet, 02/12/2026).
- **Réponses et relances** (`?section=agent`, adresse inchangée) : réponse automatique, fenêtre, nombre et jours des
  relances, et le lien « Tester les réglages enregistrés ».
- **Alertes** (`?section=alertes`) : alertes des conseillers par email, heure du récapitulatif, adresse de la console.
- **Seuils et garde-fous** (`?section=seuils`) : scores de rendez-vous et de prospect froid, confiance minimale, termes
  qui engagent l'école ; l'intro rappelle que les règles de l'agent restent les mêmes.
- Mêmes champs, même barre « Enregistrer les paramètres » : pas de changement côté serveur.

## D-65 — Cas de test « un message » écrits depuis la console

**Contexte.** Les questions des évaluations étaient écrites dans des fichiers du dépôt (`eval_cases.json`,
`conversation_cases.json`, `prospect_personas.json`) : un conseiller ne pouvait pas ajouter la question qu'il entend
au salon sans passer par un développeur ou par la ligne de commande (`--cas`).

**Décision** (responsable du projet, 02/12/2026 : « les cas un par un d'abord »).
- Onglet **Cas de test** dans la page Évaluation (administrateurs, refusé en production) : créer, modifier, dupliquer,
  supprimer un cas « un message » ; les cas du dépôt restent en lecture seule et peuvent servir de modèle.
- Un cas dit ce qu'on attend : intentions et actions acceptées, transfert (attendu, interdit, sans importance) et ses
  motifs, mots qui doivent apparaître, objet d'email et longueur. Seules les valeurs que l'agent connaît sont
  proposées. Vérifié par les mêmes règles que les cas du dépôt.
- Gardés dans MongoDB (`eval_custom_cases`), hors Git. Joués avec le vrai modèle seulement ; hors ligne, un passage
  reste fait des seuls cas du dépôt.
- Hors périmètre : les conversations et les profils de prospects simulés écrits depuis la console (D-66).

## D-66 — Conversations et profils de prospects simulés écrits depuis la console

**Contexte.** Après D-65, seuls les cas « un message » s'écrivaient depuis la console ; les conversations et les
profils restaient dans les fichiers du dépôt.

**Décision** (responsable du projet, 02/12/2026).
- Dans l'onglet « Cas de test », un choix Cas un par un, Conversations, Prospects simulés (dans l'adresse, `?suite=`).
- Conversation : titre et messages du prospect (12 au plus), chacun avec des attentes facultatives (transfert, mots
  attendus, intentions, actions, motifs), vérifiées comme un cas, plus les mesures de la conversation. Les options
  avancées (profil attendu, informations déjà données, contexte) restent dans les fichiers.
- Profil : titre, objectif, façon d'écrire, ce qu'il sait de lui, premier message, 2 à 12 messages.
- Comme D-65 : MongoDB, hors Git ; vrai modèle seulement ; administrateurs ; refusé en production.

## D-67 — La vraie base de connaissances partout, questions « Base de connaissances » écrites dans la console

**Contexte.** Les documents de la campagne 2026 existent et s'importent dans la console. La base fictive chargée par
`seed-demo` faisait double emploi : le simulateur et les évaluations répondaient sur des faits fictifs, pas sur ceux de
la campagne.

**Décision** (responsable du projet, 03/12/2026).
- L'application ne lit plus les documents fictifs, en aucun environnement : simulateur, console `chat`, toutes les
  suites de la page Évaluation (cas, conversations, prospects simulés, base de connaissances) interrogent les
  documents importés dans la console. La case « Vraie recherche » disparaît.
- Sans clé d'embeddings, la page Évaluation le dit et refuse de lancer, même avec le faux modèle.
- `seed-demo` ne charge plus la base fictive et retire les documents fictifs restants ; les fichiers `demo_kb/`
  restent pour la CI et les commandes hors ligne, en recherche lexicale.
- Les questions de la suite « Base de connaissances » s'écrivent dans l'onglet « Cas de test », vue « Base de
  connaissances » : question, programme, et ce que la recherche doit retenir (un document de la base, rien car hors
  sujet, ou même sujet sans réponse). Comme D-65 : MongoDB, hors Git ; administrateurs ; refusé en production.

**Conséquence.** Les mesures portent sur les faits de la campagne ; il faut importer les documents avant d'évaluer, et
relancer la suite « Base de connaissances » après chaque import.

## D-68 — Cas de test en fichier ; les éléments du dépôt réservés à la CI

**Contexte.** Depuis D-67, la console lit la vraie base. Les cas, conversations et profils écrits dans le dépôt
attendent des faits fictifs (durée, prix, partenaire inventés) : joués sur la vraie base, ils échouent sans rien dire
de l'agent. Le contenu d'une campagne doit pouvoir changer sans toucher au code.

**Décision** (responsable du projet, 03/12/2026).
- La console ne propose plus les éléments du dépôt : ils restent des tests du code, joués par la CI et en ligne de
  commande sur la base de test, avec le faux modèle.
- La console joue ses propres éléments, avec le vrai modèle seulement : le choix du modèle disparaît de Lancer.
- Cas de test : « Importer un fichier » et « Exporter », un fichier JSON pour les quatre sortes (cas, conversations,
  profils, questions sur la base). Doublons sautés ; un élément invalide refuse tout le fichier.
- Le fichier d'une campagne est gardé hors Git (D-28), avec ses documents.

**Conséquence.** Évaluer une campagne : importer ses documents dans la base, puis son fichier de cas de test.


## D-69 — Retrait des programmes « alternance » du Master eBIHAR

**Contexte.** La liste des programmes gardait, depuis le cahier des charges, deux cibles « Master eBIHAR —
candidats en recherche d'alternance » et « Master eBIHAR — entreprises accueillant des apprentis » (D-37 les
laissait en attente de confirmation). Les documents officiels de la campagne 2026 décrivent un Master 100 % en
ligne en téléapprentissage, sans alternance : ces deux cibles n'existent pas, et l'agent pouvait annoncer une
alternance que DATUM ne propose pas.

**Décision.**
- Les cibles `master_candidates` et `master_companies` sont retirées (migration 0020) : les campagnes les perdent,
  les prospects rattachés gardent leur fiche sans programme. Le retour arrière les recrée.
- L'agent ne les connaît plus : liste des programmes, catalogue, champs à collecter. Restent eBIHAR (le Master en
  ligne) et Les Compagnons.
- Démonstration, cas de la CI, exemples et textes d'aide n'évoquent plus l'alternance.

**Conséquence.** Un prospect qui demande une alternance n'obtient pas de réponse inventée : la base de connaissances
de la campagne n'en parle pas, l'agent passe la main au conseiller (NF-10).

## D-70 — Agent ajusté après la première évaluation de la campagne 2026

**Contexte.** Premières évaluations sur la vraie base de la campagne 2026 (questions sur la base,
37 cas un par un, 5 prospects simulés) : faits exacts et sourcés, mais plusieurs défauts de forme
et un défaut de fond.

**Décision.**
- **Résumé de transfert** : la conversation est donnée au modèle comme un texte à résumer, et non
  comme des messages à poursuivre ; il répondait parfois « Veuillez me transmettre la conversation ».
  Une réponse qui n'est pas un résumé est remplacée par le résumé déterministe.
- **Message de transfert** : il nomme le sujet de la question quand le modèle l'a donné après le
  signal `[CONSEILLER]` (« Pour votre question sur les bourses d'études, je transmets… ») ; sujet
  court, sans chiffre ni lien, sinon le message fixe.
- **Style** : reformuler seulement ce que le prospect dit de lui, jamais sa question ; ne pas
  ajouter d'information non demandée (prix, dates) ; une objection est traitée avant toute question
  de qualification ; la question sur la situation ne porte plus que sur une chose ; la question
  sur le projet est courte et liée au message du prospect.
- **Mesure** : « Messages à plusieurs questions » compte aussi les questions jointes dans une
  même phrase (« …, et quel aspect… ? »).
- **Agenda des évaluations** : les évaluations de la console proposent les vrais créneaux libres
  du conseiller (agenda par défaut de la console), en lecture seule : la réservation reste
  fictive, rien n'est créé dans l'agenda. Agenda non branché : créneaux fictifs. Le rapport dit
  lequel a servi (`meta.agenda`). Le simulateur interactif garde ses créneaux fictifs.

**Conséquence.** Une nouvelle évaluation sur la même base se compare à celle du 3 décembre.

## D-71 — Agent ajusté après la deuxième évaluation de la campagne 2026

**Contexte.** Deuxième série d'évaluations (après D-70) : résumés et messages de transfert
corrigés, mais le modèle recopie la mention IA, cite ses sources internes (« les extraits ne
mentionnent pas… »), salue de nouveau en pleine conversation et jette une réponse sourcée quand il
transfère une autre partie de la question.

**Décision.**
- **Mention IA** : l'application l'ajoute elle-même ; un paragraphe où le modèle la recopie (en
  italique, ou « réponse générée par une IA ») est retiré. Une réponse franche à « je parle à un
  robot ? » reste.
- **Salutation** : en pleine conversation, « Bonjour Camille, » en tête de message est retiré.
- **Sources internes** : « les extraits / documents / informations … ne précisent pas » vaut un
  renvoi au conseiller (transfert), comme « je n'ai pas cette information ».
- **Réponse partielle** : avec le signal `[CONSEILLER]`, le modèle peut d'abord répondre à la
  partie couverte par les extraits. Seules les phrases liées au message du prospect, sans
  question et vérifiées comme le reste (infos sourcées, expressions interdites), partent devant
  le message de transfert (ex. examens depuis l'étranger, durée avec une question CPF).
- **Résumé de transfert** : il dit quelle question attend la réponse du conseiller.

**Conséquence.** Une nouvelle évaluation se compare à celle du 3 décembre (après D-70).

## D-72 — Garde-fous après la troisième évaluation de la campagne 2026

**Contexte.** Troisième série d'évaluations (après D-71) : 9/9 conversations, mais une phrase
« les extraits ne mentionnent pas… » est partie devant un transfert, le modèle a transféré une
question à laquelle les extraits répondaient (certifications), il a reposé mot pour mot une
question restée sans réponse, et la même question de fin revenait dans un cas sur trois.

**Décision.**
- **Réponse partielle** : une phrase qui renvoie au conseiller ou cite les sources internes ne
  part jamais devant le transfert, et la salutation en est retirée.
- **Signal trop prudent** : quand le modèle écrit `[CONSEILLER]` alors qu'un mot propre à la
  question se retrouve dans les extraits, il refait un essai qui lui demande de relire les
  extraits ; il garde le signal s'ils ne répondent vraiment pas.
- **Question reposée** : une question que l'agent a déjà posée mot pour mot est retirée du
  message, quelle que soit la consigne suivie par le modèle.
- **Question sur le projet** : plus d'exemple toute faite (« Qu'est-ce qui vous attire… ») ; la
  question part de ce que le prospect vient de dire ou de demander.
- **Transfert sans sujet** : une question sans réponse donne « Pour cette question, je
  transmets… ».
- **Mesure** : le résumé pour le conseiller n'est plus compté parmi les brouillons de l'agent
  (« brouillons non sourcés » le comptait à tort).

## D-73 — Rendez-vous plutôt que transfert sec pour un prospect engagé

**Contexte.** Dans les prospects simulés de la campagne 2026, aucune conversation ne finissait
sur un rendez-vous : une question absente de la base donnait un transfert sec, même pour un
prospect qualifié, et « je vais réfléchir » ou une objection répétée restaient sans suite.

**Décision.** Le responsable du projet choisit le rendez-vous.
- **Question sans réponse dans la base** : si le prospect est engagé (il a déjà échangé avec
  l'agent et dit au moins une chose sur lui), l'agent répond à ce qu'il peut, écrit « Pour votre
  question sur …, le mieux est d'en parler avec un conseiller de DATUM Academy, qui vous
  répondra », puis propose les vrais créneaux. La question en attente est gardée avec la
  proposition (`pending_question`). Sans créneau (agenda absent ou plein), le transfert a lieu
  comme avant. Un prospect au premier message, ou qui a déjà un rendez-vous proposé ou pris,
  est transféré comme avant.
- **Hésitation ou objection** : « je vais réfléchir », « j'hésite », ou un message négatif
  après au moins deux messages de l'agent : l'agent répond à ce point, puis propose les vrais
  créneaux (une fois).
- L'agent ne propose toujours pas de rendez-vous lui-même dans son texte : seule l'application
  le fait, avec de vrais créneaux.

**Conséquence.** Les cas de la console qui attendaient un transfert pour un prospect engagé
attendent désormais une proposition de rendez-vous.

## D-74 — Contrôle de sortie unique, couverture jugée par le code

**Contexte.** La quatrième évaluation de la campagne 2026 (4 décembre) montre que les fautes
restantes viennent de chemins où le texte du modèle part sans passer par tous les garde-fous :
mention des sources internes (« les extraits à notre disposition ne précisent pas… ») sur le
chemin « réponse puis créneaux », rendez-vous proposé dès le premier message, signal
`[CONSEILLER]` émis alors qu'une section de la base répond (durée), sujet de transfert inventé
après un simple remerciement. La mesure comptait aussi l'amorce écrite par le code comme texte
du modèle.

**Décision.**
- **Engagé** (D-73) : il faut qu'un message de l'agent soit déjà parti ; l'historique contient
  le message en cours, il ne suffit donc pas qu'il soit non vide.
- **Contrôle de sortie unique** (`policy.exit_check`) appliqué à tout texte du modèle, sur tous
  les chemins : mention IA recopiée retirée, salutation retirée en pleine conversation,
  question déjà posée retirée.
- **Sources internes** (« les extraits / les informations disponibles ne précisent pas »,
  « base de connaissances ») : traitées comme un renvoi au conseiller ; ces phrases ne partent
  jamais, ni dans la réponse ni dans la réponse partielle.
- **Couverture jugée par le code** : une question est couverte quand ses mots rejoignent le
  titre d'une section des extraits (« Durée et crédits »), pas un mot quelconque du texte. La
  consigne de renvoi au conseiller n'est donnée que si le message pose une question, et le sujet
  du transfert n'est gardé que s'il reprend les mots du prospect.
- **Mesure** : dans le message « réponse puis créneaux », seule la réponse rédigée par le modèle
  compte comme texte du modèle (`answer_chars`).
- **Non-régression** : `tests/test_agent_regressions.py` reprend les vraies phrases fautives des
  évaluations ; toute nouvelle faute observée y est ajoutée.

**Conséquence.** Un sujet de transfert absent de la question du prospect donne « Pour cette
question… » au lieu d'un sujet inventé.

## D-75 — Règles générales plutôt que listes de phrases ; suites de vente

**Contexte.** La cinquième évaluation (4 décembre) montre la même faute qu'avant avec d'autres
mots (« ne sont pas précisées dans les informations dont je dispose ») et une confusion de noms
(« eMIAGE » pris pour « MIAGE »). Côté vente, des prospects chauds repartent sans suite :
« j'ai toutes les informations pour réfléchir », objection dès la première réponse, demande de
rendez-vous suivie d'une liste sèche, refus d'appel sans promesse de réponse écrite.

**Décision.**
- **Information « non précisée »** : toute phrase où l'agent dit qu'une information n'est pas
  précisée, mentionnée ou indiquée, ou parle des informations « dont il dispose », vaut renvoi
  au conseiller et ne part jamais : règle générale, plus de liste de formulations.
- **Nom absent des extraits** : un sigle ou un nom à majuscules internes cité par le prospect
  (« eMIAGE », « CPF ») et absent des extraits est signalé au modèle, qui ne doit pas le
  confondre avec un nom proche ; s'il ne fait que le citer, la consigne est ignorée.
- **Hésitation** élargie (« pour réfléchir », « j'ai toutes les informations », « je vais en
  parler ») et **objection** prise en compte dès la première réponse de l'agent : réponse, puis
  vrais créneaux.
- **Demande de rendez-vous** : un accord (« Avec plaisir, faisons le point sur votre
  situation. ») précède les créneaux.
- **Refus d'appel** : le prospect qui veut une réponse écrite est transféré avec la promesse
  qu'un conseiller lui répondra par écrit dans la conversation.

**Hors code.** La fiche « le programme » de la campagne (hors Git, D-28) définit le
téléapprentissage : études en ligne, pas alternance.

## D-76 — Vente-conseil : relier, reformuler, anticiper

**Contexte.** Après D-75, la conformité est à 100 % (cas, conversations) et trois prospects
simulés sur cinq réservent un rendez-vous. Mais la technique reste celle d'une fiche à
remplir : 0 question d'exploration et 0 reformulation dans les simulations. Restent aussi
quelques défauts : rappel « je suis une intelligence artificielle » non demandé, « n'hésitez
pas à revenir vers moi » juste avant des créneaux, « Pour cette question » après une réponse
déjà complète, sujet de transfert qui prête au prospect une situation qu'il n'a pas décrite,
transfert sec d'un prospect engagé qui demande des preuves.

**Décision.**
- **Méthode de vente-conseil** donnée au modèle dès que la conversation est engagée :
  - relier chaque fait au projet du prospect (CAP) ;
  - reformuler un doute ou une objection avant d'y répondre, et proposer une piste concrète
    tirée des extraits (CRAC) ;
  - mettre en avant le fait qui répond à sa motivation (SONCAS) ;
  - anticiper sa question suivante quand les extraits y répondent.

  Les règles absolues priment : aucun fait hors des extraits.
- **Questions de qualification** : le projet et la situation se demandent par une question
  d'exploration reliée à ce qu'il vient de dire, et non par une case de fiche.
- **Contrôle de sortie** :
  - une présentation « je suis une IA » non demandée est retirée ; elle reste si le prospect
    demande s'il parle à un robot ;
  - devant de vrais créneaux, les phrases de clôture (« n'hésitez pas à revenir vers moi »,
    « prenez le temps ») sont retirées.
- **Rendez-vous** :
  - après une réponse déjà donnée, l'amorce devient « Pour aller plus loin sur votre
    situation, un conseiller… » ;
  - un sujet en « votre … » est écarté si le prospect n'a rien dit de lui ;
  - un prospect engagé dont la demande exige un conseiller reçoit une réponse puis de vrais
    créneaux, sauf s'il refuse l'appel (D-75).

**Hors code.** Les fiches de la campagne (hors Git, D-28) gagnent trois sections qui
permettent d'anticiper, tirées des documents officiels :
- commencer avant la rentrée : parcours Oracle Associate gratuits ;
- justifier ses certificats Oracle pour le tarif réduit ;
- reconnaissance du diplôme : Master of Science européen accrédité, ECTS.

## D-77 — Répondre à la question posée, pas à côté

**Contexte.** La septième évaluation de la campagne 2026 (4 décembre, v4) mesure l'effet de
D-76 : sur les prospects simulés, les questions d'exploration passent de 0 à 1 et les
reformulations de 0 à 2, et les cinq conversations sont conformes. Cinq échecs restent :
- trois cas (« bourses », « reconnu par l'État », « Erasmus Mundus ») : l'agent répond avec un
  fait voisin (le prix, l'accréditation européenne) au lieu de transférer la question ;
- une durée écrite en toutes lettres (« un ou deux ans », « une année ») n'est pas reconnue
  comme réponse à « combien de temps dure… » : elle disparaît devant le transfert CPF.

**Décision.**
- **Méthode de vente** : un fait voisin ne remplace jamais la réponse ; si les extraits ne
  répondent pas à la question elle-même, le signal du conseiller est utilisé pour cette partie.
- **Noms absents des extraits** (D-75) : un nom propre en milieu de phrase (« Erasmus »,
  « l'État ») est signalé comme un sigle.
- **Durées** : « un an », « un ou deux ans », « une année » relient la réponse à la question de
  durée, comme « 2 ans ».

**Hors code.** Les cas de test de la campagne (hors Git, D-28) acceptent « une année » et
« un ou deux ans » comme réponse de durée, conformes à la fiche.

## D-78 — Console aux couleurs de DATUM Academy

**Contexte.** La console est un outil interne de DATUM Academy, présenté en soutenance. Elle
portait le nom IAGORA, une tuile « ▪ » et un accent bleu générique.

**Décision.**
- **Nom** : la console s'appelle « DATUM Academy » (menu, onglet du navigateur, page de connexion).
  IAGORA reste le nom du projet dans le dépôt et la documentation.
- **Logo et symbole** : repris du site public de l'école, dessinés en `currentColor`
  (`components/ds/DatumLogo.tsx`) ; le symbole sert d'icône d'onglet (`app/icon.svg`).
- **Couleurs** : accent `#126B8B`, le bleu `#167FA4` de l'école un peu foncé pour le contraste (6:1 sur blanc, 5:1 au moins sur les fonds gris), `#4aa9cc` en thème sombre ; panneau
  de connexion bleu nuit, avec le violet `#3A3580` de l'école.
- **Exception à D-28** : le logo et les couleurs de l'école entrent dans le dépôt, avec l'accord de
  DATUM. Les documents de l'école restent hors de Git.
