# Parcours conseiller — lot 4

## Utilisation

1. Ouvrir un prospect reçu. S'il n'a aucune campagne, choisir explicitement sa
   campagne et sa source dans la file « À attribuer » (lot 2).
2. Sur la fiche, chaque rattachement présente son étape, ses scores et son
   conseiller. Un administrateur peut affecter, réaffecter ou retirer le
   conseiller ; seuls les comptes actifs ADMIN/ADVISOR sont proposés.
3. Administrateurs et conseillers peuvent changer l'étape avec un motif non
   vide. La nouvelle étape et son auteur sont enregistrés dans l'historique.
   Un observateur consulte sans action d'écriture.
4. Consulter les interactions paginées et ouvrir l'échange lié. Le contenu
   canonique des messages est dans la conversation, sans copie dans le journal
   SQL. La réponse du conseiller se fait dans Conversations.
5. Utiliser « Mes prospects » et « Moi » dans Conversations pour retrouver les
   prospects du contexte commercial courant. Dans une campagne particulière,
   le filtre conseiller porte sur le contexte courant de cette campagne.
   L'export reprend le filtre conseiller et le choix d'inclure les données fictives.

Les liens directs ouvrent une conversation ou une tâche même hors de la page
chargée ou des filtres affichés. Une tâche qui n'est plus en attente renvoie un
message explicite ; son échange reste consultable dans Conversations.
La file « À traiter » affiche 50 éléments par page ; les interactions, 20.

**Premiers contacts** (décision D-29). Les premiers messages préparés après un import ont leur propre type
dans « À traiter ». Chacun s'ouvre et se décide comme un brouillon ; après en avoir relu quelques-uns,
**Valider les N premiers contacts affichés** valide la page en une fois, après confirmation (au plus 100 ;
un brouillon déjà traité ou devenu non éligible est ignoré et compté). Les envois restent étalés dans la
fenêtre d'envoi.

**Oppositions à vérifier.** Un « stop », « désinscrire » ou « unsubscribe » est toujours enregistré tout
de suite. Quand il apparaît dans une question ou un message long (12 mots ou plus), la demande peut parler
d'autre chose (« comment me désinscrire de mon école actuelle ? ») : elle arrive aussi dans « À traiter ».
Le conseiller confirme l'opposition ; si ce n'était pas une demande d'arrêt, un administrateur rétablit le
consentement depuis la même tâche. Les formules sans équivoque (« ne me contactez plus », « STOP » seul…)
ne créent pas de tâche.

## Convention des indicateurs

- Une campagne compte un prospect une seule fois dans ses totaux, étapes,
  niveaux et score moyen : le rattachement le plus récemment actif dans **cette
  campagne** fait référence (`last_seen_at` décroissant, puis `id` décroissant).
- Les décomptes par source restent distincts : leur somme peut dépasser le
  total de prospects uniques. Aucun score ni historique de source n'est fusionné.
- La fiche campagne affiche le rattachement de cette campagne, selon la même
  règle. Les identifiants de source et de lien campagne/source sont distincts.
- L'entonnoir global retient le contexte courant de chaque prospect, dont la
  première apparition sur ce rattachement date des 30 derniers jours. Un même
  prospect n'est pas additionné plusieurs fois entre campagnes/sources.
- Les statistiques excluent les données fictives. La liste prospects les
  inclut tant que le filtre d'exclusion n'est pas activé. Les signaux forts du
  tableau de bord continuent de retenir le meilleur score ouvert par prospect.

Cette convention corrige le double comptage ; elle ne crée pas de score consolidé.

## Vérification et limites

Les tests API couvrent le parcours réception → attribution → affectation →
réponse conseiller → étape → historique/indicateurs, les rôles, les liens
directs et le cas d'un prospect multisource. Les tests navigateur vérifient les
formulaires et parcours avec API simulée ; ils ne prouvent pas une livraison email.

L'affectation administrative peut désormais se définir au niveau de la campagne,
avec héritage et exceptions : voir [affectation par campagne](campaign-ownership.md). Une
réaffectation conserve les interactions, scores et événements d'étape ; son
auteur est journalisé côté serveur, sans nouveau journal d'affectation en base.
Les intégrations de rendez-vous et la recette IONOS restent des lots séparés.

La construction de la file de tâches et des décisions traitées conserve la
limite existante de 500 conversations examinées. La pagination parcourt cette
fenêtre ; les liens directs vers une tâche en attente ciblent sa conversation et
ne dépendent pas de cette fenêtre. Une file de volume supérieur demandera une
requête agrégée et des compteurs exhaustifs avant exploitation à cette échelle.

## Suivre l'agent en temps réel

- **Bulle de l'agent, sur tous les écrans** (en bas à gauche) : « L’agent rédige… » avec trois points animés quand
  l'agent traite un message ou va le faire (emails regroupés, nouvel essai), puis « Terminé » quelques secondes. Un
  clic l'ouvre : chaque conversation traitée, son étape, un lien vers elle et vers la page Agent. Une attente qui
  demande un conseiller (mode manuel, campagne à attribuer) n'y figure pas : elle reste sur la page Agent. Rien ne
  s'affiche quand l'agent ne traite rien.
- **Tâches de fond** (même bulle) : l'envoi des messages validés (« Envoi de 2 messages… ») et les relances en
  cours la font apparaître ; un échec du dernier passage sur la boîte email aussi, en orange. Ouverte, elle dit
  quand la boîte a été relevée et quand elle le sera, combien de messages validés attendent leur envoi et combien
  de relances sont en cours (`GET /agent/background`, nombres seulement ; un conseiller ne compte que ses
  prospects, la boîte de l'école reste commune).
- **Régénérer un brouillon** : pendant la réécriture, le brouillon s'estompe et « L’agent réécrit la réponse » donne
  l'étape en cours ; la nouvelle version s'ouvre ensuite dans la file, marquée « Nouvelle version » et surlignée.
- **Après validation** : dans « Traités », l'état d'envoi se relit tout seul (toutes les 3 s) jusqu'à « Envoyée »,
  marquée d'une coche, ou jusqu'à un échec.
- **Nouvel élément à traiter** : quand la file « À traiter » grandit (brouillon prêt, transfert, incident), un
  message discret le dit, quel que soit l'écran, avec **Ouvrir À traiter**. Le compteur est relu à la fin de
  chaque traitement de l'agent et toutes les 30 s (onglet visible seulement) ; rien n'est annoncé au premier
  chargement ni quand le nombre baisse.
- **Conversation ouverte** : l'encadré « Activité de l’agent en direct » montre les étapes (relu toutes les 2 s
  pendant un traitement). L'étape « Choix de la suite » donne l'action retenue et un lien **Pourquoi ce choix ?**
  vers la fiche du prospect, onglet « Décisions de l'agent », où se trouvent la justification et la trace.
- Le journal ne contient que des libellés fixes et des nombres : jamais le texte du modèle ni le contenu d'un
  message (voir `services/agent_activity.py`).
