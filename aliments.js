// Calculs sur les aliments d'un repas, et bibliothèque apprise des repas (D78) qui sert à créer les fiches
// au premier lancement (fiches.js). Chaque repas garde les valeurs utilisées ce jour-là.
// Seul calcul : glucides d'un aliment = quantité × glucides pour 100 g. Aucune dose, aucun conseil.

/** Clé de regroupement : minuscules, sans accents ni espaces superflus. */
export function cle(nom) {
  return String(nom || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ").trim();
}

// Précision complète pour le calcul, le stockage et l'export ; on enlève seulement le bruit binaire des flottants
// (0,1 + 0,2). L'arrondi au gramme est réservé à l'affichage (grammes()).
const net = (x) => Number(x.toPrecision(12));
/** Affichage : grammes arrondis à l'unité. */
export const grammes = (x) => String(Math.round(x));
const possede = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Saisie liée (D85) : portions ⇄ poids ⇄ glucides. `par` = le champ tapé par le parent ; les deux autres sont calculés.
 * Une équivalence, jamais une consigne : rien n'est proposé ni prérempli. Précision complète, arrondi à l'affichage seulement.
 * portion = { nom, g } ou null. Rend { quantite_g, glucides_g, nb_portions } (null si incalculable).
 */
export function lier(glucides_100g, par, valeur, portion = null) {
  const vide = { quantite_g: null, glucides_g: null, nb_portions: null };
  if (valeur == null || !(valeur > 0) || glucides_100g == null) return vide;
  let q;
  if (par === "poids") q = valeur;
  else if (par === "portions") { if (!portion?.g) return vide; q = valeur * portion.g; }
  else if (par === "glucides") { if (!(glucides_100g > 0)) return vide; q = (valeur * 100) / glucides_100g; }
  else return vide;
  q = net(q);
  return { quantite_g: q, glucides_g: net((q * glucides_100g) / 100), nb_portions: portion?.g ? net(q / portion.g) : null };
}

/** Glucides d'un aliment (g), ou null s'il manque la quantité ou les glucides pour 100 g (manquant ≠ 0). */
export function glucidesAliment(a) {
  if (a.quantite_g == null || a.glucides_100g == null) return null;
  return net((a.quantite_g * a.glucides_100g) / 100);
}

/** Total des glucides d'une liste d'aliments, ou null si un seul est incomplet. */
export function totalGlucides(aliments) {
  if (!aliments.length) return null;
  let t = 0;
  for (const a of aliments) {
    const g = glucidesAliment(a);
    if (g == null) return null;
    t += g;
  }
  return net(t);
}

/** Erreur de saisie d'un aliment, ou null. */
export function erreurAliment(a) {
  if (!cle(a.nom)) return "Nommez chaque aliment.";
  if (a.quantite_g == null || a.quantite_g <= 0 || a.quantite_g > 3000) return `${a.nom} : quantité en grammes.`;
  if (a.glucides_100g == null || a.glucides_100g < 0 || a.glucides_100g > 100) return `${a.nom} : glucides pour 100 g, entre 0 et 100.`;
  if (a.sucres_100g != null && (a.sucres_100g < 0 || a.sucres_100g > a.glucides_100g))
    return `${a.nom} : les sucres font partie des glucides (pas plus que ${String(a.glucides_100g).replace(".", ",")} g).`;
  return null;
}

/**
 * Bibliothèque du téléphone : une fiche par aliment déjà noté, avec les valeurs de sa saisie la plus récente,
 * plus les favoris (gardés dans les réglages, pour survivre à la suppression d'un repas),
 * plus la base commune publiée avec l'app (lecture seule) : ce qui a été noté sur ce téléphone passe devant.
 * Tri : favoris, puis les plus utilisés, puis les plus récents, puis la base commune.
 */
export function bibliotheque(saisies, favoris = {}, commune = []) {
  const fiches = new Map();
  const repas = saisies.filter((s) => !s.supprime && s.type === "repas" && Array.isArray(s.aliments))
    .sort((a, b) => a.instant - b.instant);
  for (const s of repas) {
    for (const a of s.aliments) {
      const k = cle(a.nom);
      if (!k) continue;
      const f = fiches.get(k) || { cle: k, usages: 0, fiche_version: 0 };
      fiches.set(k, { ...f, nom: a.nom, glucides_100g: a.glucides_100g, sucres_100g: a.sucres_100g ?? null,
        usages: f.usages + 1, dernier: s.instant,
        aliment_id: f.aliment_id || a.aliment_id || null, fiche_version: Math.max(f.fiche_version, a.fiche_version || 1),
        source_nutritionnelle: a.source_nutritionnelle || "declaration" });
    }
  }
  for (const [k, fav] of Object.entries(favoris)) {
    if (!fiches.has(k)) fiches.set(k, { cle: k, usages: 0, dernier: 0, nom: fav.nom, glucides_100g: fav.glucides_100g,
      sucres_100g: fav.sucres_100g ?? null });
  }
  for (const c of commune) {
    const k = cle(c.nom);
    if (!fiches.has(k)) fiches.set(k, { cle: k, usages: 0, dernier: -1, nom: c.nom, glucides_100g: c.glucides_100g,
      sucres_100g: c.sucres_100g ?? null, commune: true });
  }
  return [...fiches.values()].map((f) => ({ ...f, favori: possede(favoris, f.cle) }))
    .sort((a, b) => (b.favori - a.favori) || (b.usages - a.usages) || (b.dernier - a.dernier));
}

/** Texte court : « pâtes 150 g + compote 100 g ». */
export function resumeAliments(aliments) {
  return aliments.map((a) => `${a.nom}${a.quantite_g != null ? " " + String(a.quantite_g).replace(".", ",") + " g" : ""}`).join(" + ");
}

/** Base commune publiée avec l'app (bibliotheque.json) : seules les fiches valides sont gardées. */
export function lireCommune(doc) {
  if (!doc || doc.schema !== "bibliotheque-commune-1" || !Array.isArray(doc.aliments)) return [];
  return doc.aliments.filter((a) => a && typeof a.nom === "string" && typeof a.glucides_100g === "number"
    && (a.sucres_100g == null || typeof a.sucres_100g === "number")
    && !erreurAliment({ ...a, quantite_g: 1 }))
    .map((a) => ({ nom: a.nom, glucides_100g: a.glucides_100g, sucres_100g: a.sucres_100g ?? null }));
}
