# Base de connaissances (RAG)

Le RAG (*Retrieval-Augmented Generation*) donne à l'agent des faits **vérifiés** au lieu de les laisser deviner par le
modèle (F-14, NF-10). Pour chaque message du prospect : on cherche les extraits de documents les plus proches de sa
question, on les donne au modèle comme seule source de faits, puis le code vérifie que la réponse n'avance aucun
chiffre absent de ces extraits.

## Parcours d'une question

```
question du prospect
  → embedding (vecteur de 768 nombres)                 [port EmbeddingModel : Gemini, remplaçable]
  → recherche des extraits les plus proches (cosinus)  [PostgreSQL + pgvector, filtre par programme]
  → seuil de pertinence (RAG_MIN_SCORE)                [en dessous : l'extrait est écarté]
  → aucun extrait ? question précise ⇒ transfert au conseiller (question_hors_base)
  → extraits ⇒ le modèle rédige ; le code vérifie les chiffres ; la source est tracée dans le message
  → extraits du même sujet mais sans la réponse ⇒ le modèle écrit [CONSEILLER] ; rien n'est envoyé,
    transfert au conseiller (question_hors_base)
```

## Documents

Un document est un fichier Markdown :

```markdown
---
title: Programme eBIHAR
target: ebihar_students      (omis ou « all » : valable pour tous les programmes)
---
## Durée et rythme
Le programme dure 18 mois…

## Conditions d'admission
…
```

Découpage : une section `##` = un extrait (coupé par paragraphes au-delà de ~900 caractères). Chaque extrait est
préfixé du titre du document et de sa section (« Programme eBIHAR — Durée et rythme : … »), ce qui améliore la
recherche et fournit la source citée. **Un fait par phrase claire** donne de meilleures réponses qu'un long texte.

L'agent ne cherche que dans les documents de la **cible du prospect** et dans ceux marqués « toutes ».

## Interface d'administration

La page **Base de connaissances** de la console (groupe « Agent » du menu) permet, sans ligne de commande :

- de lister les documents (programme, nombre d'extraits, mise à jour, marque « Fictif ») et de lire leurs sections ;
- d'**ajouter ou modifier** un document (saisie ou chargement d'un fichier `.md`) et de le **supprimer** : réservé aux
  administrateurs ; le texte source est conservé pour pouvoir être modifié ;
- de **tester une question** : extraits trouvés, score de chacun et verdict du seuil (tout rôle) ;
- de **recalculer les vecteurs** après un changement de modèle (administrateur) ; une bannière signale les documents
  concernés et l'absence de clé d'embeddings.

API : `GET /knowledge/status | documents | documents/{slug}`, `PUT/DELETE /knowledge/documents/{slug}`,
`POST /knowledge/search`, `POST /knowledge/reindex` (écritures réservées aux administrateurs).

## Apprendre des questions sans réponse (D-50)

Quand l'agent transfère une question faute d'extrait (motif `question_hors_base`), la demande « Réponses à
compléter » de **À traiter** porte un encart **Apprendre de cette question** :

1. **Ajouter à la base** ouvre un formulaire pré-rempli : la question du prospect, la dernière réponse écrite par le
   conseiller dans la conversation après le transfert, et le programme du prospect. Le conseiller reformule la
   question de façon générale (sans nom ni donnée personnelle) et **propose** la réponse.
2. Un **administrateur** la relit dans l'onglet **Réponses proposées** de la Base de connaissances : il peut corriger
   la question, la réponse ou le programme, puis **valider** ou **refuser** (motif facultatif, visible du conseiller).
   Un administrateur qui ajoute lui-même la réponse la valide du même geste.
3. La réponse validée devient une section `## question` du document **« Questions des prospects »** de son programme
   (`questions-prospects-<code>`), ou du document commun (`questions-prospects`). Une question déjà présente (même
   intitulé) est remplacée, pas dupliquée. L'agent s'en sert dès la question suivante.

Rien n'entre dans la base sans validation. Les propositions sont dans MongoDB (`kb_suggestions`, pas de migration).
Effacement d'un prospect : ses propositions non validées sont supprimées ; une réponse validée reste dans la FAQ,
sans lien ni question d'origine.

API : `GET /knowledge/suggestions` (`?status=pending`, `?conversation_id=`), `GET /knowledge/suggestions/prefill`,
`POST /knowledge/suggestions` (conseiller, administrateur), `POST /knowledge/suggestions/{id}/approve | reject`
(administrateur).

## Commandes (`python -m app.cli …`, via `docker compose exec backend`)

| Commande | Rôle |
|---|---|
| `kb-ingest <fichier ou dossier>` | Ajoute ou met à jour des documents `.md` ; idempotent (un document inchangé n'est pas recalculé) |
| `kb-list` | Liste les documents, leur cible, leur nombre d'extraits, leur modèle d'embedding |
| `kb-search "question" [--target …]` | Affiche les extraits trouvés, leur score et s'ils passent le seuil |
| `kb-reindex` | Recalcule tous les vecteurs (après un changement de `EMBEDDING_MODEL` / fournisseur) |
| `kb-delete <slug>` / `kb-delete --demo` | Supprime un document / tous les documents fictifs |
| `kb-eval` | (dev) Mesure la recherche sur des questions types et aide à régler le seuil ; `--json <chemin>` pour la page Évaluation (D-35) |

Depuis D-67, l'application ne lit que les documents importés dans la console : le simulateur, la console `chat` et
toutes les évaluations de la page Évaluation interrogent la vraie base. Les fichiers fictifs
(`backend/app/devtools/demo_kb/`) ne servent plus qu'aux tests de la CI et aux commandes d'évaluation hors ligne, en
recherche lexicale, sans passer par la base. `seed-demo` ne les charge plus et retire ceux qu'une version antérieure
avait chargés (marqués `is_demo`) ; `kb-delete --demo` fait de même.

## Importer les documents officiels de DATUM (décision D-28)

Le responsable fournit et importe lui-même les documents (programmes, admission, financement) : ils ne passent ni
par Git ni par un outil externe.

1. Pour chaque sujet, un fichier Markdown validé par DATUM, avec un titre `#` et des sections `##` courtes (une
   information par section : durée, rythme, conditions, coût, financement…). Indiquer le programme visé dans la page
   « Base de connaissances » (ou le laisser vide pour une information valable pour tous).
2. Les déposer depuis la console (Base de connaissances → « Ajouter un document »), ou sur le serveur :
   `docker compose … exec iagora-api python -m app.cli kb-ingest /chemin/vers/le/dossier`.
3. Lancer `kb-eval` puis ajuster `RAG_MIN_SCORE` si besoin (voir ci-dessous).
4. Ajouter dans Paramètres → « Seuils et garde-fous » les termes propres à DATUM qui engagent l'école (dispositifs de
   financement, labels) : une réponse qui les cite sans document validé sera bloquée.
5. Vérifier avec le simulateur ou `eval-agent --live` que l'agent répond à partir des nouveaux documents.

## Régler le seuil de pertinence

`RAG_MIN_SCORE` (défaut 0,6) est la similarité cosinus minimale. Trop bas : l'agent s'appuie sur des extraits peu
liés à la question ; trop haut : il transfère des questions auxquelles la base sait répondre. Après tout changement
de modèle ou de documents, lancer `kb-eval` : il affiche le score le plus bas des questions pertinentes et le plus
haut des questions hors sujet ; le bon seuil se situe entre les deux.

Le seuil ne peut pas tout trier. Une question du même sujet sans réponse dans les documents (« Quel salaire à
la sortie ? », « Proposez-vous un logement ? ») ramène des extraits proches, au même score que les vraies
réponses. `kb-eval` affiche ces questions à part (`ℹ`), sans les compter en échec. C'est l'agent qui les traite :
il signale que les extraits ne répondent pas (`[CONSEILLER]`) et l'application transfère au conseiller, au lieu
d'envoyer « un conseiller vous répondra » sans prévenir personne.

## Garde-fous

- Seuil de pertinence : un extrait peu pertinent n'est jamais transmis au modèle.
- Les vecteurs d'un autre modèle d'embedding sont ignorés (ils ne sont pas comparables) : après un changement de
  modèle, `kb-list` signale « RÉINDEXER » et la recherche ne renvoie rien tant que `kb-reindex` n'a pas été lancé.
- Panne ou quota des embeddings, ou clé absente : aucun extrait, donc transfert au conseiller (jamais de réponse devinée).
- Documents fictifs exclus en production ; aucun secret ni donnée personnelle dans les documents.

## Limites actuelles

- Une question de suivi très courte (« et le prix ? », moins de six mots) est cherchée avec les deux messages
  précédents du prospect (D-43) ; une question plus longue est cherchée seule. La règle est déterministe : une
  question qui change de sujet sans le dire peut encore manquer de contexte.
- Les documents officiels de DATUM Academy restent à importer (procédure ci-dessus) ; la base de démonstration est
  fictive.
- Le chargement se fait en ligne de commande ; une page d'administration viendra avec le tableau de bord.
