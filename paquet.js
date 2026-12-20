// Paquet de fiches (D85, D91) : sauvegarde des aliments et des menus habituels dans un fichier, et passage d'un téléphone à l'autre.
// Pas de repas, pas de date de saisie. Les photos des fiches y sont (D92). Rien n'est fusionné en silence : une valeur différente est montrée au parent,
// qui choisit ; par défaut, ce qui est sur le téléphone est gardé (D79).
import { erreurFiche, corrigerFiche } from "./fiches.js";
import { cle } from "./aliments.js";

export const SCHEMA_PAQUET = "clarisense-aliments-1";
const CHAMPS_FICHE = ["aliment_id", "fiche_version", "nom", "etat_preparation", "glucides_100g", "sucres_100g", "source_nutritionnelle",
  "source_date", "portions", "resucrage", "repas", "favori", "masquee", "modifieLe"];
const TEXTE_MAX = 300; // aucun champ long dans une fiche ou un menu
const PHOTO_MAX = 1_400_000; // caractères, pour une photo réduite par l'app

const garder = (o, champs) => Object.fromEntries(champs.filter((k) => k in o).map((k) => [k, o[k]]));

/** photos : [{ aliment_id, sorte, jpeg }] (texte, voir photos.js). */
export function genererPaquet(fiches, menus, appareil, now, photos = []) {
  return { schema: SCHEMA_PAQUET, exporte_le: new Date(now).toISOString(), appareil: appareil || "",
    fiches: fiches.map((f) => garder(f, CHAMPS_FICHE)), menus: menus.map((m) => garder(m, ["id", "nom", "lignes", "modifieLe"])),
    ...(photos.length ? { photos } : {}) };
}

export function nomPaquet(appareil, now) {
  const slug = String(appareil || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "telephone";
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, "0");
  return `clarisense_aliments_${slug}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}

/** Lit et vérifie un paquet ; lève une erreur lisible si le fichier n'en est pas un. */
export function lirePaquet(texte) {
  let d;
  try { d = JSON.parse(texte); } catch { throw new Error("Ce fichier n'est pas une sauvegarde d'aliments ClariSense."); }
  if (!d || d.schema !== SCHEMA_PAQUET || !Array.isArray(d.fiches) || !Array.isArray(d.menus || [])) {
    throw new Error("Ce fichier n'est pas une sauvegarde d'aliments ClariSense.");
  }
  const long = (v) => (typeof v === "string" ? v.length > TEXTE_MAX : v && typeof v === "object" ? Object.values(v).some(long) : false);
  const { photos: images = [], ...reste } = d;
  if (long(reste)) throw new Error("Fichier refusé : il contient un texte trop long pour une fiche d'aliment.");
  const fiches = d.fiches.map((f) => garder(f, CHAMPS_FICHE));
  for (const f of fiches) {
    const e = typeof f.aliment_id !== "string" || !f.aliment_id ? "fiche sans identifiant" : erreurFiche({ ...f, portions: f.portions || [] });
    if (e) throw new Error(`Fichier refusé (${f.nom || "aliment sans nom"}) : ${e}`);
  }
  const menus = (d.menus || []).filter((m) => m && typeof m.nom === "string" && Array.isArray(m.lignes))
    .map((m) => ({ id: String(m.id || ""), nom: m.nom, modifieLe: m.modifieLe || 0,
      lignes: m.lignes.filter((l) => l && typeof l.aliment_id === "string").map((l) => ({ aliment_id: l.aliment_id, nom: String(l.nom || ""),
        portion: l.portion && typeof l.portion.g === "number" ? { nom: String(l.portion.nom || ""), g: l.portion.g } : null,
        par: ["poids", "glucides", "portions"].includes(l.par) ? l.par : "poids", valeur: typeof l.valeur === "number" ? l.valeur : null })) }));
  const ids = new Set(fiches.map((f) => f.aliment_id));
  // une photo = un JPEG fait par l'app, rattaché à une fiche du fichier ; tout autre contenu est ignoré
  const photos = (Array.isArray(images) ? images : []).filter((p) => p && ids.has(p.aliment_id) && ["emballage", "tableau"].includes(p.sorte)
    && typeof p.jpeg === "string" && p.jpeg.length <= PHOTO_MAX && p.jpeg.startsWith("/9j/") && /^[A-Za-z0-9+/]+={0,2}$/.test(p.jpeg))
    .map((p) => ({ aliment_id: p.aliment_id, sorte: p.sorte, jpeg: p.jpeg }));
  return { appareil: String(d.appareil || ""), exporte_le: d.exporte_le || "", fiches, menus, photos };
}

/**
 * Ce que l'import changerait. Une fiche du fichier est reconnue par son identifiant, sinon par son nom.
 * Rend { nouvelles, differentes: [{ locale, fichier }], identiques, menusNouveaux, menusDifferents: [{ locale, fichier }], menusIdentiques }.
 * Les identifiants des aliments dans les menus du fichier sont ramenés à ceux du téléphone.
 */
export function comparer(locales, menusLocaux, paquet, now) {
  const parId = new Map(locales.map((f) => [f.aliment_id, f]));
  const parNom = new Map(locales.filter((f) => !f.masquee).map((f) => [cle(f.nom), f]));
  const correspondance = new Map();
  const r = { nouvelles: [], differentes: [], identiques: 0, menusNouveaux: [], menusDifferents: [], menusIdentiques: 0 };
  for (const f of paquet.fiches) {
    const locale = parId.get(f.aliment_id) || parNom.get(cle(f.nom));
    if (!locale) { r.nouvelles.push({ ...f, portions: f.portions || [], favori: !!f.favori, resucrage: !!f.resucrage, repas: f.repas !== false, masquee: !!f.masquee }); continue; }
    correspondance.set(f.aliment_id, locale.aliment_id);
    const valeurs = { nom: f.nom, etat_preparation: f.etat_preparation, glucides_100g: f.glucides_100g, sucres_100g: f.sucres_100g ?? null,
      source_nutritionnelle: f.source_nutritionnelle, source_date: f.source_date ?? null, portions: f.portions || [] };
    if (corrigerFiche(locale, valeurs, now).fiche_version === locale.fiche_version) r.identiques++;
    else r.differentes.push({ locale, fichier: valeurs });
  }
  const menusParNom = new Map(menusLocaux.map((m) => [cle(m.nom), m]));
  for (const m of paquet.menus) {
    const mm = { ...m, lignes: m.lignes.map((l) => ({ ...l, aliment_id: correspondance.get(l.aliment_id) || l.aliment_id })) };
    const locale = menusParNom.get(cle(m.nom));
    if (!locale) r.menusNouveaux.push(mm);
    else if (JSON.stringify(locale.lignes) === JSON.stringify(mm.lignes)) r.menusIdentiques++;
    else r.menusDifferents.push({ locale, fichier: { ...mm, id: locale.id } });
  }
  r.photos = (paquet.photos || []).map((p) => ({ ...p, aliment_id: correspondance.get(p.aliment_id) || p.aliment_id }));
  return r;
}
