# Rendez-vous : agenda des conseillers et visioconférence

Quand un prospect demande un échange, l'agent propose des **créneaux réellement libres** dans l'agenda
du conseiller qui lui est attribué, réserve le créneau choisi et envoie le lien de visioconférence.
Il n'invente jamais une disponibilité (NF-10). Sans agenda branché, la demande est **transférée au
conseiller** avec une fiche de transfert (motif « agenda non branché »).

Code : `app/integrations/calendar/` derrière le port `Calendar` ; le graphe de l'agent n'en dépend pas.

## Brancher l'agenda depuis la console (recommandé, sans `.env`)

**Une fois, par l'administrateur — Google Cloud** (console.cloud.google.com) :

1. Créer (ou choisir) un projet, activer **Google Calendar API**.
2. *Écran de consentement OAuth* : type **Interne** si les conseillers ont des comptes Google Workspace de
   l'école (aucune validation Google), sinon **Externe** : en mode « Test », ajouter chaque conseiller comme
   *utilisateur test* (limite : 100 ; Google peut alors faire expirer l'autorisation au bout de 7 jours —
   publier l'application pour un usage durable). Champs d'application : `calendar.events`,
   `calendar.freebusy`, `openid`, `email`.
3. *Identifiants* → **Créer un ID client OAuth** → type **Application Web** → *URI de redirection
   autorisés* : l'adresse affichée dans IAGORA (**Intégrations → Agenda**), par exemple
   `https://dev.iagora.neosolve.info/api/v1/calendar/google/callback` (en local :
   `http://localhost:8000/api/v1/calendar/google/callback`).

**Dans IAGORA — Intégrations → Agenda** : mode « Google Agenda de chaque conseiller », identifiant et code
secret du client (chiffré, jamais réaffiché), agenda par défaut pour les prospects sans conseiller,
**Enregistrer**. Effet immédiat, sans redémarrage. La carte liste les agendas connectés.

**Chaque conseiller — Mon compte → Mon agenda** : **Connecter mon agenda Google**, autoriser chez Google,
retour automatique dans la console. L'agent utilise alors l'agenda **principal** de ce compte : créneaux
libres (freeBusy) et réservation. « Déconnecter » révoque l'accès chez Google. Si l'accès est révoqué
côté Google, la console l'indique (« à reconnecter ») et les demandes de rendez-vous sont transférées.

Sans agenda connecté pour le conseiller du prospect (ni agenda par défaut), la demande est transférée au
conseiller : escalade normale, pas un incident. Diagnostic : `python -m app.cli calendar-check --advisor
<email du conseiller>` (ne réserve rien).

## Brancher Zoom depuis la console (sans `.env`)

**Intégrations → Zoom**, trois modes (effet au prochain rendez-vous, sans redémarrage) :

| Mode | À créer sur marketplace.zoom.us | Effet |
|---|---|---|
| Aucun | — | Rendez-vous réservé sans lien de visioconférence. |
| Compte Zoom de l'école | Application **Server-to-Server OAuth** (Account ID, Client ID, Client secret ; droits : créer des réunions pour les utilisateurs du compte, ex. `meeting:write:meeting:admin`) | Réunion créée au nom du conseiller s'il a un compte Zoom dans l'école, sinon de l'**hôte par défaut**. |
| Compte de chaque conseiller | Application **General** (gérée par l'utilisateur) : Client ID, Client secret, **URL de redirection** affichée dans IAGORA ; droits : `meeting:write:meeting`, `user:read:user` | Chaque conseiller clique **Connecter mon compte Zoom** dans *Mon compte* ; réunion à son nom. Sans compte connecté : rendez-vous sans lien. |

Les secrets sont chiffrés en base et jamais réaffichés. Zoom remplace le jeton de renouvellement à chaque
usage : IAGORA conserve automatiquement le nouveau. Une autorisation révoquée s'affiche « à reconnecter »
et la réservation concernée est transférée au conseiller. Zoom peut exiger une URL de redirection en
HTTPS : utiliser alors l'environnement `dev` publié plutôt que `localhost`.

## Choisir le mode (`CALENDAR_PROVIDER`, ancien réglage par le `.env`)

Ce réglage ne sert que tant qu'aucun agenda n'est enregistré dans la console.


| Valeur | Effet |
|---|---|
| `none` (défaut) | Pas d'agenda : toute demande de rendez-vous est transférée à un conseiller. |
| `demo` | Créneaux **fictifs** et lien fictif (`zoom.example.com`). Recette locale. **Refusé en production.** |
| `google` | Google Calendar du conseiller + réunion Zoom. |

## Invitation et rappel du prospect (D-47)

- **Invitation Google** : avec l'agenda connecté depuis la console (OAuth), le prospect est ajouté comme
  invité de l'événement et Google lui envoie l'invitation depuis l'agenda du conseiller (`sendUpdates=all`).
  Le lien reste aussi dans la réponse de l'agent. Avec un compte de service (`.env`), pas d'invitation
  (voir plus bas).
- **Rappel la veille** : environ 24 h avant le début, l'agent écrit au prospect sur sa conversation ouverte
  (son canal habituel) : date, heure, fuseau, lien, et « En cas d'empêchement, il suffit de répondre à ce
  message ». Texte écrit par le code, sans contenu commercial : il part **sans validation**, même en mode
  assisté, comme l'accusé de transfert. Un seul rappel par rendez-vous.
- Pas de rappel : en mode manuel, hors de la fenêtre d'envoi (Paramètres), pour un rendez-vous qui n'est
  plus « planifié », réservé moins de 24 h avant son début (la confirmation vient de partir), vers un
  prospect désinscrit, fictif ou sans conversation ouverte. Si la veille tombe hors fenêtre (rendez-vous
  le lundi matin), le rappel part à la réouverture de la fenêtre, jusqu'à 30 minutes avant le début.
- **Agenda relu avant le rappel (D-59)** : l'événement est relu dans l'agenda du conseiller juste avant
  l'envoi.
  - Annulé ou supprimé dans Google : pas de rappel, et le rendez-vous passe à « annulé » dans IAGORA.
  - Déplacé : l'heure enregistrée suit Google, et le rappel part la veille de la nouvelle heure, avec cette
    heure.
  - Google injoignable ou en erreur, ou événement introuvable dans l'agenda (par exemple, le conseiller a
    connecté un autre compte depuis) : le rappel part comme avant, avec une note dans le résumé du passage.
  - Agenda de démonstration : rien n'est relu.
- Exécuté par l'exécuteur des relances (même bail, même cadence `FOLLOW_UP_INTERVAL_SECONDS`). Chaque rappel
  est réclamé dans MongoDB (`appointment_reminders`) : deux instances n'envoient pas le même.

## Règles de disponibilité

Réglables dans `.env` : `CALENDAR_TIMEZONE` (Europe/Paris), `CALENDAR_WORK_DAYS` (`1,2,3,4,5` = lundi à
vendredi), `CALENDAR_WORK_START_HOUR` / `CALENDAR_WORK_END_HOUR` (9 / 18), `CALENDAR_SLOT_MINUTES` (30),
`CALENDAR_MIN_NOTICE_HOURS` (4 : pas de créneau dans les prochaines heures), `CALENDAR_HORIZON_DAYS` (14),
`CALENDAR_BUFFER_MINUTES` (0 : marge autour des rendez-vous existants).
L'agent propose jusqu'à 3 créneaux, sur des jours différents quand c'est possible. Au moment de réserver,
la disponibilité est **revérifiée** : si le créneau a été pris entre-temps, la demande est transférée.
Un créneau **déjà passé** (ou à moins de 15 minutes) quand le prospect le choisit n'est jamais réservé :
l'agent propose de nouveaux créneaux. Deux prospects qui choisissent le même créneau du même conseiller au
même moment sont traités l'un après l'autre (bail MongoDB) ; le second voit le créneau pris.
Un conseiller **désactivé**, ou qui n'est plus conseiller, ne reçoit plus de rendez-vous : l'agenda par
défaut prend le relais, sinon la demande est transférée.

## Google Calendar par compte de service (`.env`, alternative)

L'agenda utilisé est celui du conseiller attribué au prospect (son **email de compte IAGORA** = identifiant
d'agenda). À défaut, l'agenda commun `GOOGLE_CALENDAR_DEFAULT_ID`.

1. Dans Google Cloud : créer un projet, activer **Google Calendar API**, créer un **compte de service** et
   télécharger sa clé JSON (jamais dans Git, S-04).
2. Chaque conseiller **partage son agenda** avec l'adresse du compte de service (`…@….iam.gserviceaccount.com`),
   avec le droit « Apporter des modifications aux événements ».
3. Renseigner dans `.env` la clé **sur une seule ligne**, entre apostrophes :
   ```
   CALENDAR_PROVIDER=google
   GOOGLE_SERVICE_ACCOUNT_JSON='{"type":"service_account", ... }'
   ```
   PowerShell, pour obtenir la ligne : `(Get-Content cle.json -Raw | ConvertFrom-Json | ConvertTo-Json -Compress)`.
   Alternative hors Docker : `GOOGLE_SERVICE_ACCOUNT_FILE=/chemin/cle.json`.

Limite connue : un compte de service ne peut pas inviter le prospect à l'événement sans délégation à
l'échelle du domaine. Dans ce mode, le prospect n'est donc pas invité : il reçoit son lien **dans la
réponse de l'agent** et le rappel de la veille ; l'événement du conseiller contient son email et le lien.

## Zoom

Application **Server-to-Server OAuth** (marketplace.zoom.us) avec le droit de créer des réunions
(`meeting:write:meeting:admin`, ou `meeting:write:admin` selon l'interface), puis dans `.env` :
```
ZOOM_ACCOUNT_ID=…
ZOOM_CLIENT_ID=…
ZOOM_CLIENT_SECRET=…
ZOOM_HOST_USER=me
```
La réunion est créée au nom du conseiller si son email a un compte Zoom dans l'organisation, sinon au nom de
`ZOOM_HOST_USER`. Sans identifiants Zoom, le rendez-vous est réservé **sans lien** de visioconférence.

## Tester

```powershell
docker compose up -d
docker compose exec backend python -m app.cli calendar-check --advisor conseiller@exemple.com
```
La commande affiche l'état de Google (et le nombre de créneaux trouvés) et de Zoom. **Elle ne réserve rien.**
En mode `demo`, elle liste les créneaux fictifs. Puis, dans la console, un prospect qui demande un rendez-vous
reçoit des créneaux ; son choix crée le rendez-vous (visible dans l'agenda et dans IAGORA).

## Cas d'échec et comportement

| Situation | Comportement |
|---|---|
| `CALENDAR_PROVIDER=none` | Transfert normal, motif « agenda non branché » (escalade, pas incident). |
| Limite de débit Google/Zoom (429) | Jusqu'à 3 essais rapprochés, y compris pour une création (rien n'a été créé). |
| Google/Zoom en erreur (réseau, droits, 5xx) | Lecture des disponibilités : 3 essais ; création : un seul essai (pour ne pas dupliquer). Puis transfert, motif « agenda indisponible » (incident). |
| Réunion Zoom créée mais événement Google refusé | La réunion Zoom est supprimée ; transfert, motif « réservation impossible ». |
| Agenda non partagé avec le compte de service | Erreur explicite demandant de le partager. |
| Aucun créneau libre sur la période | Transfert, motif « aucun créneau ». |
| Créneau pris entre la proposition et le choix | Transfert, motif « réservation impossible ». |


## Consulter les rendez-vous

L’écran **Rendez-vous** liste les réservations enregistrées dans IAGORA. Il propose
« À venir » (y compris les rendez-vous en cours) et « Passés », des filtres par statut
et conseiller, et les liens vers le prospect et la visio lorsqu’elle existe.
Les heures utilisent le fuseau du navigateur affiché à l’écran. Les conseillers
arrivent sur leurs rendez-vous ; tous les rôles authentifiés peuvent consulter la liste.

La consultation ne contacte ni Google ni Zoom. Les modifications ou annulations faites
directement dans Google ne sont reprises dans IAGORA qu'à la relecture qui précède le rappel
de la veille (D-59) ; sinon, les statuts affichés sont ceux stockés dans IAGORA.

## Annuler, déplacer et clôturer un rendez-vous (D-60, D-61)

Le conseiller du prospect, ou un administrateur, agit depuis l'écran **Rendez-vous** ; un
observateur consulte seulement.

- **Annuler** (rendez-vous à venir), avec un **motif** obligatoire, gardé dans IAGORA et
  jamais envoyé au prospect :
  - l'événement est supprimé de l'agenda du conseiller ; avec l'agenda connecté par OAuth,
    Google prévient le prospect invité ;
  - la réunion Zoom est supprimée ;
  - un court message écrit par le code (date, heure, fuseau, « il suffit de répondre à ce
    message ») part au prospect sur sa conversation ouverte, sans brouillon, comme le rappel ;
  - si Google refuse la suppression, rien ne change dans IAGORA et l'écran le dit ; si
    l'agenda n'est plus branché ou si Zoom refuse, l'annulation est enregistrée et l'écran
    dit ce qui reste à supprimer à la main.
- **Déplacer** (rendez-vous à venir, D-61) : la fenêtre propose les créneaux libres de l'agenda
  du conseiller, lus à son ouverture (mêmes règles de disponibilité que les propositions de
  l'agent). Juste avant de déplacer, le serveur vérifie que le créneau choisi est toujours libre
  (sinon 409, rien ne bouge), avec le même verrou que la réservation. Puis :
  - l'événement Google change d'heure (Google prévient le prospect invité) et la réunion Zoom
    aussi ; le lien de connexion ne change pas ;
  - un court message écrit par le code donne la nouvelle heure au prospect et rappelle le lien ;
  - le rappel de la veille est préparé de nouveau pour la nouvelle heure ;
  - « Déplacé », avec la note facultative, son auteur et sa date, s'affiche sous le statut.
  Si Google refuse, rien ne change (502) ; si Zoom refuse, l'écran dit que la réunion est à
  déplacer à la main.
- **Réalisé** ou **Absent** (rendez-vous commencé) :
  - « Réalisé » fait passer les parcours du prospect encore à « Rendez-vous planifié » à
    « Rendez-vous réalisé », avec le nom du conseiller dans l'historique ;
  - « Absent » propose, coché par défaut, d'écrire au prospect pour fixer un autre rendez-vous ;
    une note facultative reste dans IAGORA.
- Un rendez-vous terminé encore « planifié » apparaît dans **À traiter** (« Rendez-vous à
  clôturer »), avec les mêmes boutons.
- Rien n'est envoyé à un prospect désinscrit ; sans conversation ouverte, l'écran le signale.
- Chaque décision garde son motif, son auteur et sa date (`status_reason`, `status_changed_by`,
  `status_changed_at`, migration 0019). Une seconde décision sur le même rendez-vous est refusée
  (409).
- API : `POST /appointments/{id}/cancel` (`reason`), `GET /appointments/{id}/slots`,
  `POST /appointments/{id}/reschedule` (`start_at`, `end_at`, `reason`) et
  `POST /appointments/{id}/close` (`outcome` : `done` ou `no_show`, `reason`, `notify_prospect`).
