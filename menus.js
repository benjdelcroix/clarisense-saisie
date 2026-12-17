// Menus habituels (D90) : repas types enregistrés par le parent (ex. « Petit-déj habituel » : pain, pâte à tartiner, yaourt à boire, pomme).
// Un menu = la liste des aliments (par leur fiche) avec la quantité habituelle que le parent a lui-même notée.
// Choisir un menu remplit le repas ; chaque quantité reste modifiable, des aliments peuvent être ajoutés ou retirés.
// Les valeurs nutritionnelles viennent toujours de la fiche du jour (jamais d'une copie gardée dans le menu).
// Le menu reste sur le téléphone : il n'est pas dans l'export d'analyse (le repas enregistré, lui, l'est, comme tout repas).

const CLE = "clarisense.menus.v1";
const lire = () => { try { const l = JSON.parse(localStorage.getItem(CLE) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
const ecrire = (l) => localStorage.setItem(CLE, JSON.stringify(l));
const cleNom = (n) => String(n || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

export const menus = {
  tous: () => lire().sort((a, b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" })),
  parNom: (nom) => lire().find((m) => cleNom(m.nom) === cleNom(nom)) || null,
  /** Enregistre (ou remplace, même nom) un menu. */
  enregistrer(menu) {
    const l = lire().filter((m) => m.id !== menu.id && cleNom(m.nom) !== cleNom(menu.nom));
    l.push(menu); ecrire(l); return menu;
  },
  supprimer(id) { ecrire(lire().filter((m) => m.id !== id)); },
};

/**
 * Menu à partir des lignes d'un repas. ligne = { fiche, portions, portion, par, valeur } où valeur est le nombre tapé
 * dans le champ « par » (poids, glucides ou portions), ou null.
 */
export function menuDepuisLignes(nom, lignes, id, now) {
  return { id, nom: nom.trim(), modifieLe: now, lignes: lignes.map((a) => ({
    aliment_id: a.fiche.aliment_id, nom: a.fiche.nom,
    portion: a.portion != null && a.portions[a.portion] ? { nom: a.portions[a.portion].nom, g: a.portions[a.portion].g } : null,
    par: a.par === "portions" && a.portion == null ? "poids" : a.par || "poids",
    valeur: a.valeur ?? null })) };
}

/**
 * Lignes du menu avec les fiches actuelles. parId(aliment_id) → fiche ou null.
 * Rend { lignes: [{ fiche, portion: index | null, par, valeur }], manquants: [noms d'aliments sans fiche] }.
 */
export function lignesDuMenu(menu, parId) {
  const lignes = []; const manquants = [];
  for (const l of menu.lignes || []) {
    const fiche = parId(l.aliment_id);
    if (!fiche || fiche.masquee) { manquants.push(l.nom); continue; }
    let portion = null;
    if (l.portion) {
      const k = (fiche.portions || []).findIndex((p) => p.nom === l.portion.nom && p.g === l.portion.g);
      portion = k >= 0 ? k : null;
    }
    // portion disparue de la fiche : la quantité en portions n'a plus de sens, on laisse la case vide
    const perdue = l.par === "portions" && portion == null;
    lignes.push({ fiche, portion, par: perdue ? "poids" : l.par, valeur: perdue ? null : l.valeur });
  }
  return { lignes, manquants };
}
