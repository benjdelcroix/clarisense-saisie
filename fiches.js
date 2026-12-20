// Fiches aliments (D81, D82, contrat saisie-app-4) : une fiche par aliment, séparée des repas.
// Fiche = { aliment_id, fiche_version, nom, etat_preparation, glucides_100g, sucres_100g, source_nutritionnelle, source_date,
//           portions: [{ nom, g }] (conditionnement lu sur l'emballage, D85), resucrage (produit de resucrage, D85),
//           repas (aliment de repas ; absent = oui, D92),
//           favori, masquee, modifieLe }.
// Un repas garde une copie des valeurs de la fiche utilisée ce jour-là : corriger une fiche ne réécrit jamais le passé.
// Les fiches se corrigent dans « Journal · Mes aliments » ; dans un repas, on ne tape que le poids.
// Aucune dose, aucun conseil, aucun indice glycémique.
import { cle, erreurAliment, bibliotheque } from "./aliments.js";

export const ETATS = { cru: "Cru", cuit: "Cuit", prepare: "Préparé", inconnu: "Inconnu" };
export const SOURCES = { etiquette: "Étiquette", base_commune: "Base commune", declaration: "Déclaration" };
// Champs qui font une nouvelle version de la fiche (favori et masquage n'en font pas).
const VALEURS = ["nom", "etat_preparation", "glucides_100g", "sucres_100g", "source_nutritionnelle", "source_date", "portions"];
const egal = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/** Erreur d'une fiche, ou null. */
export function erreurFiche(f) {
  const e = erreurAliment({ ...f, quantite_g: 1 });
  if (e) return e;
  if (!(f.etat_preparation in ETATS)) return "Choisissez cru, cuit, préparé ou inconnu.";
  if (!(f.source_nutritionnelle in SOURCES)) return "Indiquez d'où viennent les valeurs.";
  if (f.source_date != null && !/^\d{4}-\d{2}-\d{2}$/.test(f.source_date)) return "Date de la source : jour, mois, année.";
  for (const p of f.portions || []) {
    if (!String(p.nom || "").trim()) return "Nommez chaque portion (ex. pot, pâte, bouteille).";
    if (!(p.g > 0 && p.g <= 3000)) return `Portion « ${p.nom} » : poids en grammes.`;
  }
  return null;
}

/** Provenance courte, affichée sous l'aliment : « étiquette · 12 déc. », « base commune », « déclaration ». */
export function provenance(f) {
  const s = (SOURCES[f.source_nutritionnelle] || "Déclaration").toLowerCase();
  if (!f.source_date) return s;
  const [, m, j] = f.source_date.split("-").map(Number);
  return `${s} · ${j} ${MOIS[m - 1]}`;
}

/** Nouvelle fiche, version 1. */
export function nouvelleFiche(champs, aliment_id, now) {
  return { aliment_id, fiche_version: 1, nom: champs.nom.trim(), etat_preparation: champs.etat_preparation || "inconnu",
    glucides_100g: champs.glucides_100g, sucres_100g: champs.sucres_100g ?? null,
    source_nutritionnelle: champs.source_nutritionnelle || "declaration", source_date: champs.source_date ?? null,
    portions: champs.portions || [], resucrage: !!champs.resucrage, repas: champs.repas !== false, favori: !!champs.favori, masquee: false, modifieLe: now };
}

/** Fiche corrigée : version suivante si une valeur change, même version sinon. */
export function corrigerFiche(fiche, champs, now) {
  const v = { ...fiche, ...champs, nom: (champs.nom ?? fiche.nom).trim() };
  const change = VALEURS.some((k) => !egal(k === "portions" ? v[k] || [] : v[k], k === "portions" ? fiche[k] || [] : fiche[k]));
  return change ? { ...v, fiche_version: fiche.fiche_version + 1, modifieLe: now } : { ...v, fiche_version: fiche.fiche_version };
}

/**
 * Copie de la fiche gardée dans un repas ou un resucrage, avec ce qui a été donné (clés dans l'ordre du contrat v5).
 * q = { portion: {nom, g} | null, quantite_g, glucides_g, nb_portions, par: "portions" | "poids" | "glucides" }.
 */
export function alimentDuRepas(fiche, q) {
  const p = q.portion && q.nb_portions != null ? q.portion : null;
  return { aliment_id: fiche.aliment_id, fiche_version: fiche.fiche_version, nom: fiche.nom, etat_preparation: fiche.etat_preparation,
    portion_nom: p ? p.nom : null, portion_g: p ? p.g : null, nb_portions: p ? q.nb_portions : null,
    quantite_g: q.quantite_g, glucides_g: q.glucides_g, glucides_100g: fiche.glucides_100g, sucres_100g: fiche.sucres_100g ?? null,
    quantite_saisie_par: q.par === "portions" && !p ? "poids" : q.par || "poids",
    source_nutritionnelle: fiche.source_nutritionnelle, source_date: fiche.source_date ?? null };
}

/**
 * Première ouverture après la mise à jour : fiches reconstruites à partir des repas et des favoris déjà notés
 * (bibliothèque apprise D78). Identifiant repris du repas s'il existe.
 */
export function migrer(saisies, favoris, nouvelId, now) {
  return bibliotheque(saisies, favoris).filter((b) => !b.commune && !erreurAliment({ ...b, quantite_g: 1 })).map((b) => ({
    ...nouvelleFiche({ nom: b.nom, glucides_100g: b.glucides_100g, sucres_100g: b.sucres_100g,
      source_nutritionnelle: b.source_nutritionnelle || "declaration" }, b.aliment_id || nouvelId(), now),
    fiche_version: b.fiche_version || 1, favori: !!b.favori }));
}

/** Fiches visibles triées : favoris, puis ordre alphabétique. */
export function trier(fiches) {
  return fiches.filter((f) => !f.masquee)
    .sort((a, b) => (b.favori - a.favori) || a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }));
}

/**
 * Recherche par nom (sans accents ni casse) : fiches du téléphone d'abord, puis la base commune (lecture seule)
 * pour les noms qui n'ont pas encore de fiche ici.
 */
export function chercher(fiches, commune, texte, n = 6) {
  const q = cle(texte);
  if (!q) return [];
  const ici = trier(fiches).filter((f) => cle(f.nom).includes(q));
  const vus = new Set(fiches.map((f) => cle(f.nom)));
  const base = commune.filter((c) => cle(c.nom).includes(q) && !vus.has(cle(c.nom))).map((c) => ({ ...c, commune: true }));
  return [...ici, ...base].slice(0, n);
}

/** Fiche existante portant ce nom (doublon), hors la fiche elle-même. */
export const homonyme = (fiches, nom, sauf = null) =>
  fiches.find((f) => !f.masquee && f.aliment_id !== sauf && cle(f.nom) === cle(nom)) || null;

// ------------------------------------------------------------------ stockage du téléphone
const CLE = "clarisense.fiches.v1";
const CLE_HISTORIQUE = "clarisense.fiches.historique.v1";
const lire = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } };

export const fiches = {
  initialisee: () => localStorage.getItem(CLE) != null,
  toutes: () => lire(CLE, []),
  parId: (id) => lire(CLE, []).find((f) => f.aliment_id === id) || null,
  /** Enregistre une fiche ; l'ancienne version, si elle diffère, passe dans l'historique (jamais effacée). */
  enregistrer(f) {
    const liste = lire(CLE, []);
    const i = liste.findIndex((x) => x.aliment_id === f.aliment_id);
    if (i >= 0 && liste[i].fiche_version !== f.fiche_version) {
      localStorage.setItem(CLE_HISTORIQUE, JSON.stringify([...lire(CLE_HISTORIQUE, []), liste[i]]));
    }
    if (i >= 0) liste[i] = f; else liste.push(f);
    localStorage.setItem(CLE, JSON.stringify(liste));
    return f;
  },
  remplacerTout(liste) { localStorage.setItem(CLE, JSON.stringify(liste)); },
  historique: (id) => lire(CLE_HISTORIQUE, []).filter((f) => f.aliment_id === id),
};
