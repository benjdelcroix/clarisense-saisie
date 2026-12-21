// Heure d'un événement tapée par le parent (D76) : « 23:40 », « 2340 », « 23h40 », « 9h » ; jamais de décalage relatif.
// Fonctions pures, testées dans test/heure.test.mjs.
import { local } from "./export.js";

/** « HH:MM » normalisé, ou null si ce n'est pas une heure valide. */
export function lireHeure(texte) {
  const t = String(texte || "").trim().toLowerCase().replace(/\s/g, "");
  let m = t.match(/^(\d{1,2})[:h.](\d{2})?$/) || t.match(/^(\d{1,2})h?$/);
  let h, mn;
  if (m) { h = +m[1]; mn = m[2] != null ? +m[2] : 0; }
  else if ((m = t.match(/^(\d{3,4})$/))) { h = +t.slice(0, -2); mn = +t.slice(-2); }
  else return null;
  if (h > 23 || mn > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(mn).padStart(2, "0")}`;
}

/** Heure actuelle « HH:MM » dans le fuseau. */
export const maintenant = (ms, timeZone) => local(ms, timeZone).heure;

/** Instant (ms) au jour local donné et à l'heure locale donnée, dans le fuseau. */
function aLaDate(date, heure, timeZone) {
  // première estimation en UTC, puis correction du décalage du fuseau (deux passes pour les changements d'heure)
  const cible = Date.parse(`${date}T${heure}:00Z`);
  let ms = cible;
  for (let i = 0; i < 2; i++) {
    const l = local(ms, timeZone);
    ms += cible - Date.parse(`${l.date}T${l.heure}:00Z`);
  }
  return ms;
}

/**
 * Instant de l'événement.
 * jour = null : la dernière fois qu'il a été cette heure-là (« 23:40 » tapé à 2 h = hier 23:40), sauf si cette heure
 *   arrive dans moins de PROCHE (« 00:30 » tapé à minuit = dans 30 min, donc prévu ; D93). Une minute de tolérance.
 * jour = « AAAA-MM-JJ » : ce jour-là.
 */
export const PROCHE = 3 * 3600000;
export function instantDe(heure, jour, now, timeZone) {
  const h = lireHeure(heure);
  if (!h) return null;
  if (jour) return aLaDate(jour, h, timeZone);
  const jours = [-1, 0, 1].map((d) => aLaDate(local(now + d * 86400000, timeZone).date, h, timeZone));
  const avenir = jours.find((x) => x > now + 60000 && x <= now + PROCHE);
  return avenir ?? jours.filter((x) => x <= now + 60000).at(-1);
}
