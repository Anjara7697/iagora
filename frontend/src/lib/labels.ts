// Libellés français des valeurs techniques de l'API.

import type { Role } from "./types";

/** Rôles des comptes (menu du compte, Mon compte, Équipe). */
export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Administrateur",
  ADVISOR: "Conseiller",
  VIEWER: "Observateur",
};

export const STAGES: Record<string, string> = {
  new: "Nouveau",
  to_qualify: "À qualifier",
  contacted: "Contacté",
  in_conversation: "En conversation",
  qualified: "Qualifié",
  meeting_proposed: "RDV proposé",
  meeting_scheduled: "RDV planifié",
  meeting_done: "RDV effectué",
  applied: "Candidature déposée",
  converted: "Converti",
  to_follow_up: "À relancer",
  lost: "Perdu",
};

export const LEVELS: Record<string, string> = {
  cold: "Froid",
  warm: "Tiède",
  hot: "Chaud",
  very_hot: "Très chaud",
};

/** Intentions que l'agent lit dans un message (cas de test de la page Évaluation, D-65). */
export const INTENTS: Record<string, string> = {
  question: "Question",
  interested: "Intérêt",
  meeting_request: "Demande de rendez-vous",
  slot_choice: "Choix d’un créneau",
  meeting_declined: "Refus du rendez-vous",
  not_interested: "Pas intéressé",
  opt_out: "Demande d’arrêt",
  needs_advisor: "Demande un conseiller",
  other: "Autre",
};

export const ACTIONS: Record<string, string> = {
  continue_conversation: "Poursuivre l’échange",
  propose_meeting: "Proposer un rendez-vous",
  book_meeting: "Réserver le rendez-vous",
  human_handoff: "Transférer à un conseiller",
  nurture: "Entretenir (relance)",
  opt_out: "Désinscription",
  close: "Clôturer",
};

export const HANDOFF_REASONS: Record<string, string> = {
  inscription_a_verifier: "Inscription à confirmer",
  candidature_a_verifier: "Candidature à vérifier",
  question_hors_base: "Question hors base de connaissances",
  situation_sensible: "Situation sensible",
  donnees_personnelles: "Demande sur ses données personnelles (RGPD)",
  demande_conseiller: "Le prospect demande un conseiller",
  llm_indisponible: "Modèle de langage indisponible",
  reponse_non_verifiable: "Réponse non vérifiable",
  agenda_indisponible: "Agenda indisponible",
  agenda_non_configure: "Rendez-vous à planifier (agenda non branché)",
  aucun_creneau: "Aucun créneau disponible",
  reservation_impossible: "Réservation impossible",
  incertitude: "Incertitude du modèle",
};

export const CONSENT: Record<string, string> = {
  unknown: "Inconnu",
  granted: "Accordé",
  opted_out: "Désinscrit",
};

export const label = (
  map: Record<string, string>,
  key: string | null | undefined,
): string => (key ? (map[key] ?? key) : "-");

export function fullName(p: {
  first_name: string | null;
  last_name: string | null;
  email: string | null;
}): string {
  const name = [p.first_name, p.last_name].filter(Boolean).join(" ");
  return name || p.email || "(anonyme)";
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("fr-FR", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

export const CONVERSATION_STATUS: Record<string, string> = {
  open: "Ouverte",
  handed_off: "En attente d’un conseiller",
  closed: "Clôturée",
};

export const CHANNELS: Record<string, string> = {
  email: "Email",
  facebook: "Messenger",
  instagram: "Instagram",
  linkedin: "LinkedIn",
};

/** Prénom affichable à partir de l'identifiant (« nadia.cohen » → « Nadia »). */
export const firstNameOf = (username: string) => {
  const first = username.split(/[.\s_@-]+/).filter(Boolean)[0] ?? "";
  return first ? first[0].toUpperCase() + first.slice(1).toLowerCase() : "";
};

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts[0]?.[0] ?? "?").concat(parts[1]?.[0] ?? "").toUpperCase();
}

/** « il y a 2 h », « il y a 3 j » ; au-delà d'une semaine, la date. */
export function relativeTime(
  iso: string | null | undefined,
  now: number = Date.now(),
): string {
  if (!iso) return "-";
  const minutes = Math.max(
    0,
    Math.round((now - new Date(iso).getTime()) / 60000),
  );
  if (minutes < 1) return "à l’instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 8) return `il y a ${days} j`;
  return new Date(iso).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
  });
}

export const PRIORITIES: Record<string, string> = {
  critical: "Critique",
  high: "Élevée",
  medium: "Moyenne",
  low: "Faible",
};

export const RISKS: Record<string, string> = {
  low: "Faible",
  medium: "Moyen",
  high: "Élevé",
};

export const DRAFT_STATUS: Record<string, string> = {
  pending: "Brouillon en attente de validation",
  approved: "Validé",
  rejected: "Refusé",
  superseded: "Remplacé par une nouvelle version",
  cancelled: "Annulé (désinscription)",
};

export const DELIVERY: Record<string, string> = {
  simulated: "Reçu dans la boîte fictive",
  not_sent: "Prêt à envoyer",
  sending: "Envoi en cours",
  sent: "Distribué",
  failed: "Échec d’envoi",
  blocked: "Envoi bloqué",
};

export const TARGETS: Record<string, string> = {
  ebihar_students: "eBIHAR — étudiants",
  compagnons_pros: "Les Compagnons — professionnels",
  master_candidates: "Master eBIHAR — candidats",
  master_companies: "Master eBIHAR — entreprises",
};

export const CAMPAIGN_STATUS: Record<string, string> = {
  draft: "Brouillon",
  active: "Active",
  inactive: "En pause",
};

/** Effet du statut sur l'arrivée des prospects (seule une campagne active en reçoit). */
export const CAMPAIGN_STATUS_EFFECT: Record<string, string> = {
  draft: "Ne reçoit pas encore de prospects : activez-la pour démarrer.",
  active: "Reçoit les prospects qui arrivent par ses sources.",
  inactive: "Ne reçoit plus de nouveaux prospects tant qu’elle n’est pas réactivée.",
};

export const SOURCE_TYPES: Record<string, string> = {
  ads: "Publicité",
  form: "Formulaire",
  landing_page: "Page d’atterrissage",
  webinar: "Webinaire",
  import: "Import",
};

export const PLATFORMS: Record<string, string> = {
  linkedin: "LinkedIn",
  meta: "Meta",
  web: "Site web",
  email: "Email",
};

/** Étapes regroupées pour l'entonnoir d'une campagne. */
export const FUNNEL: { title: string; stages: string[] }[] = [
  { title: "À qualifier", stages: ["new", "to_qualify"] },
  { title: "En échange", stages: ["contacted", "in_conversation"] },
  { title: "Qualifiés", stages: ["qualified"] },
  {
    title: "Rendez-vous",
    stages: ["meeting_proposed", "meeting_scheduled", "meeting_done"],
  },
  { title: "Candidature", stages: ["applied"] },
  { title: "Convertis", stages: ["converted"] },
  { title: "À relancer", stages: ["to_follow_up"] },
  { title: "Perdus", stages: ["lost"] },
];

export function formatDay(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleDateString("fr-FR") : "-";
}

/** Période lisible, y compris ouverte : « 01/09/2026 → 30/09/2026 », « Depuis le … », « Jusqu’au … », « Sans dates ». */
export function formatPeriod(start: string | null | undefined, end: string | null | undefined): string {
  if (start && end) return `${formatDay(start)} → ${formatDay(end)}`;
  if (start) return `Depuis le ${formatDay(start)}`;
  if (end) return `Jusqu’au ${formatDay(end)}`;
  return "Sans dates";
}

/** Titre de l'écran selon la route, pour le titre du document (les plus spécifiques d'abord). */
const PAGE_TITLES: [string, string][] = [
  ["/appointments", "Rendez-vous"],
  ["/dashboard", "Tableau de bord"],
  ["/analytics", "Analyses"],
  ["/agent", "Agent"],
  ["/campaigns/new", "Nouvelle campagne"],
  ["/campaigns/", "Campagne"],
  ["/campaigns", "Campagnes"],
  ["/prospects/import", "Import de prospects"],
  ["/prospects/", "Fiche prospect"],
  ["/prospects", "Prospects"],
  ["/conversations", "Conversations"],
  ["/todo", "À traiter"],
  ["/knowledge", "Base de connaissances"],
  ["/integrations", "Intégrations"],
  ["/team", "Équipe"],
  ["/settings/testing", "Tests et démonstration"],
  ["/settings", "Paramètres"],
  ["/account", "Mon compte"],
  ["/login", "Connexion"],
  ["/simulator", "Simulateur"],
  ["/evaluation/", "Passage d’évaluation"],
  ["/evaluation", "Évaluation"],
];

/** Titre du document d'un écran : « Prospects · IAGORA ». */
export const documentTitle = (pathname: string) => `${pageTitle(pathname)} · IAGORA`;

export function pageTitle(pathname: string): string {
  if (pathname === "/") return "Aujourd’hui";
  return (
    PAGE_TITLES.find(
      ([prefix]) => pathname === prefix || pathname.startsWith(prefix),
    )?.[1] ?? "IAGORA"
  );
}

/** Prospect fictif (simulateur, démonstration) : adresse réservée, jamais contactée pour de vrai. */
export const isDemoEmail = (email: string | null | undefined): boolean =>
  !!email && email.trim().toLowerCase().endsWith("@demo.example.com");

/** Champs du profil collectés par l'agent (F-09), en français. */
export const PROFILE_FIELDS: Record<string, string> = {
  education_level: "Niveau d’études",
  objective: "Objectif",
  study_level: "Niveau d’études",
  field_of_study: "Domaine d’études",
  goal: "Projet",
  availability: "Disponibilité",
  start_term: "Rentrée visée",
  location: "Lieu ou format",
  budget: "Budget",
  city: "Ville",
  profession: "Profession",
  company: "Entreprise",
  experience: "Expérience",
};

/** État d'exécution d'un brouillon décidé : lisible après traitement. */
export const EXECUTION: Record<string, string> = {
  pending: "À valider",
  approved: "Approuvée, prête à envoyer",
  sending: "Envoi en cours",
  sent: "Envoyée",
  failed: "Échec d’envoi",
  blocked: "Envoi bloqué",
  rejected: "Refusée",
};

export const APPOINTMENT_STATUS: Record<string, string> = {
  proposed: "Proposé", scheduled: "Planifié", done: "Réalisé", cancelled: "Annulé", no_show: "Absent",
};
