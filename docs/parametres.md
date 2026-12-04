# Paramètres de la console

**Paramètres** (administrateur) regroupe les réglages de l'agent qui demandaient auparavant de modifier le
`.env` du serveur. Ils s'appliquent **sans redémarrage** : l'API les relit à chaque requête et les tâches
de fond (relances, relève email, file des réponses) à chaque passage. Les valeurs du `.env` restent la
valeur de départ ; « Revenir aux valeurs du serveur » efface les réglages de la console.

| Section | Réglages |
|---|---|
| Intelligence artificielle | fournisseur (Gemini, OpenAI), modèle principal, **modèle de secours**, clé d'API (chiffrée, jamais réaffichée), créativité ; bouton **Tester le modèle** (réglages saisis, non enregistrés) |
| Réponses et relances (`?section=agent`) | réponse automatique à chaque nouveau message, fenêtre horaire des relances, semaine seulement, nombre maximum de relances sans réponse |
| Alertes (`?section=alertes`) | alertes des conseillers par email (D-49), heure du récapitulatif, adresse de la console pour les liens |
| Seuils et garde-fous (`?section=seuils`) | seuils de décision (score de rendez-vous, score d'un prospect froid, confiance minimale) et termes qui engagent l'école (décision D-27, valeurs à confirmer par DATUM) |
| Emails | mention de désinscription, **mentions IA** (message relu par un conseiller, message envoyé sans relecture ; toujours ajoutées), nom, couleur et logo de l'en-tête avec aperçu, fréquence de relève, création d'un prospect pour un expéditeur inconnu |
| Disponibilités des rendez-vous | jours ouvrés, début/fin de journée, durée d'un rendez-vous, délai minimum, horizon, marge entre rendez-vous, fuseau horaire |

**Modèle de secours.** Si le modèle principal reste indisponible (surcharge 503, quota) après ses nouveaux
essais, la même demande part sur le modèle de secours (même fournisseur, même clé) avant tout transfert au
conseiller. Une clé refusée ne déclenche pas le secours (le problème n'est pas la charge).

Restent côté serveur : le modèle d'**embeddings** de la base de connaissances (en changer impose
`kb-reindex`), les connexions aux bases, `JWT_SECRET_KEY` / `CONNECTORS_SECRET_KEY`, `CORS_ORIGINS` et les
réglages de déploiement.

Voir aussi : `docs/email.md` (boîte email), `docs/calendar.md` (agenda et Zoom), Équipe (comptes).

## Coût du modèle (D-58)

**Paramètres → Coût du modèle** (administrateur) : pour chaque modèle utilisé par l'agent, le prix en euros d'un
million de jetons en entrée et en sortie. Les modèles appelés sur les 90 derniers jours sont proposés d'office ; un
autre (modèle de secours) s'ajoute par son nom exact. Aucun tarif n'est écrit dans le code : reprendre celui du
contrat ou de la page du fournisseur, 0 pour une offre gratuite. Enregistrement à part (`PUT /settings/llm-prices`).

Ces prix servent au **coût estimé** d'**Analyses** (section « Consommation du modèle », même période que la page) et
de la page **Agent** (30 jours) : jetons renvoyés par le fournisseur pour chaque appel de l'agent (analyse du message
et rédaction, nouvel essai et modèle de secours compris) × prix. Prospects fictifs exclus ; la recherche documentaire
(embeddings) et les outils d'évaluation ne sont pas comptés. Un modèle utilisé sans prix laisse le total « — ».
