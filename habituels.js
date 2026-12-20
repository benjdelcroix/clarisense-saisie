// Habituels (D92) : ce qui revient chaque jour à la même heure (ex. l'insuline lente du soir), à cocher en une touche.
// Rien n'est jamais noté tout seul : une case non cochée = rien dans le journal. Cochée avant l'heure, la saisie est
// « prévue » et reste à confirmer ; cochée après, elle est notée « faite » à l'heure habituelle.
// Les valeurs sont celles que le parent a enregistrées lui-même. L'intensité d'un effort n'est pas reprise : elle se ressent.
import { local } from "./export.js";
import { instantDe } from "./heure.js";

const CLE = "clarisense.habituels.v1";
const lire = () => { try { const l = JSON.parse(localStorage.getItem(CLE) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
const ecrire = (l) => localStorage.setItem(CLE, JSON.stringify(l));
export const TYPES_HABITUELS = ["insuline_lente", "activite"];
const MIN = 60000;

export const habituels = {
  tous: () => lire().sort((a, b) => a.heure.localeCompare(b.heure)),
  ajouter(h) { ecrire([...lire(), h]); return h; },
  retirer(id) { ecrire(lire().filter((h) => h.id !== id)); },
};

/** Même contenu à la même heure : on n'ajoute pas deux fois le même habituel. */
export const memeHabituel = (a, b) => ["type", "heure", "valeur", "detail", "duree"].every((k) => (a[k] ?? null) === (b[k] ?? null));

/** Heure de l'habituel pour la journée en cours. Avant 4 h du matin, la journée est encore celle de la veille. */
export function instantDuJour(h, now, zone) {
  return instantDe(h.heure, local(now - 4 * 60 * MIN, zone).date, now, zone);
}

/** Saisie déjà notée pour cet habituel ce jour-là, ou null. Une lente tapée à la main compte aussi (pas de doublon). */
export function dejaNote(h, saisies, instant) {
  return saisies.find((s) => !s.supprime && Math.abs(s.instant - instant) < 12 * 60 * MIN
    && (s.habituel === h.id || (h.type === "insuline_lente" && s.type === h.type))) || null;
}

/** Saisie créée en cochant l'habituel (le statut est ajouté par l'appelant). */
export function saisieDe(h, instant, id, now) {
  return { id, type: h.type, instant, fin: h.type === "activite" && h.duree ? instant + h.duree * MIN : null, valeur: h.valeur ?? null,
    aliments: null, totalTape: null, motifs: [], detail: h.detail || "", intensite: null, profil: h.profil || "", commentaire: "",
    precision: "exacte", habituel: h.id, saisiLe: now, modifieLe: now, supprime: false };
}
