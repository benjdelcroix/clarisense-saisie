// Export au format saisie-app-7 (docs/CONTRAT_EXPORT_SAISIE_v4.md), lu par Warehouse.ingest_app_export (Python).
// Un export = instantané complet du téléphone, TOUTES les versions de chaque saisie, une ligne par version,
// suppressions comprises : réexporter ne crée jamais de doublon, et rien ne disparaît en silence.
// Contrat partagé : test/export.test.mjs doit reproduire ../tests/fixtures/app_export_contrat_v6.csv.
// v2 = v1 + modifie_le_utc (trace des corrections) + precision_heure (exacte, 15min, 60min).
// v3 = v2 + aliments (repas) : JSON [{nom, quantite_g, glucides_100g, sucres_100g}], valeurs saisies par le parent.
// v4 = v3 + revision, supprime, total_tape, motif ; aliments avec identité de fiche (D81, D82, D83).
// v5 = mêmes colonnes ; aliments aussi sur un resucrage, avec portion, glucides donnés et champ tapé (D85, D86).
//      Jamais de photo dans l'export d'analyse.
// v6 = v5 + statut (fait, prevu) ; plusieurs motifs de resucrage, séparés par « | » (D92).
// v7 = mêmes colonnes ; tout type peut être noté à l'avance. « prevu » = écrit avant l'heure de l'événement, et compte
// comme les autres (pas de confirmation) : c'est au parent de l'effacer ou le corriger s'il n'a pas lieu (D93).
import { resumeAliments, glucidesAliment } from "./aliments.js";

export const SCHEMA = "saisie-app-7";
export const PRECISIONS = { exacte: "Heure exacte", "15min": "À 15 min près", "60min": "À l'heure près" };
export const COLONNES = [
  "id", "appareil_id", "appareil", "type", "date", "heure", "instant_utc", "fin_utc", "valeur", "unite", "detail",
  "intensite", "profil", "commentaire", "saisi_le_utc", "exporte_le_utc", "schema_version", "modifie_le_utc", "precision_heure", "aliments",
  "revision", "supprime", "total_tape", "motif", "statut",
];
export const MOTIFS = ["hypo_ressentie", "alarme", "valeur_basse", "au_doigt", "douleur", "prevention", "autre"];
/** Motifs d'un resucrage, dans l'ordre de la liste (avant D92, une saisie n'en avait qu'un). */
export const motifsDe = (s) => { const l = s.motifs ?? (s.motif ? [s.motif] : []); return MOTIFS.filter((m) => l.includes(m)); };

export const finDe = (s) => s.fin ?? s.instant;

export const TYPES = {
  resucrage: { libelle: "Resucrage", unite: "g" },
  glycemie_capillaire: { libelle: "Au doigt", unite: "mg/dL" },
  insuline_rapide: { libelle: "Insuline rapide", unite: "UI" },
  insuline_lente: { libelle: "Insuline lente", unite: "UI" },
  repas: { libelle: "Repas", unite: "g" },
  activite: { libelle: "Activité", unite: "" },
  note: { libelle: "Note", unite: "" },
};
/** Types qui peuvent être notés à l'avance (D93 : tous). */
export const PREVISIBLES = Object.keys(TYPES);

/** Date et heure locales dans le fuseau donné : { date: "2026-01-05", heure: "03:15" }. */
export function local(ms, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, heure: `${p.hour}:${p.minute}` };
}

export function utc(ms) {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

/** Échappement CSV (RFC 4180). */
export function champ(v) {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** versions : toutes les versions (journal.versions()), courantes, corrigées et supprimées. */
export function genererCsv(versions, appareilId, appareil, exporteLe, timeZone) {
  if (!appareil || !appareilId) throw new Error("téléphone non identifié");
  const lignes = [COLONNES.join(",")];
  const n = (v) => (v != null ? String(v) : "");
  [...versions].sort((a, b) => (a.instant - b.instant) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    || ((a.revision || 1) - (b.revision || 1))).forEach((s) => {
    const l = local(s.instant, timeZone);
    lignes.push([
      s.id, appareilId, appareil, s.type, l.date, l.heure, utc(s.instant), s.fin != null ? utc(s.fin) : "",
      n(s.valeur), TYPES[s.type].unite, s.detail || "",
      n(s.intensite), s.profil || "", s.commentaire || "",
      utc(s.saisiLe), utc(exporteLe), SCHEMA, utc(s.modifieLe ?? s.saisiLe), s.precision || "exacte",
      (s.type === "repas" || s.type === "resucrage") && s.aliments?.length ? JSON.stringify(s.aliments.map(alimentV5)) : "",
      String(s.revision || 1), s.supprime ? "1" : "0",
      s.type === "repas" ? n(s.totalTape) : "", s.type === "resucrage" ? motifsDe(s).join("|") : "", s.statut === "prevu" ? "prevu" : "fait",
    ].map(champ).join(","));
  });
  return lignes.join("\n") + "\n";
}

/** Aliment au format v5 ; les saisies notées avant la v5 (poids seul) sont complétées sans rien inventer. */
function alimentV5(a) {
  const portion = a.portion_nom != null && a.portion_g != null && a.nb_portions != null;
  return {
    aliment_id: a.aliment_id ?? null, fiche_version: a.fiche_version ?? 1, nom: a.nom, etat_preparation: a.etat_preparation || "inconnu",
    portion_nom: portion ? a.portion_nom : null, portion_g: portion ? a.portion_g : null, nb_portions: portion ? a.nb_portions : null,
    quantite_g: a.quantite_g, glucides_g: a.glucides_g ?? glucidesAliment(a), glucides_100g: a.glucides_100g,
    sucres_100g: a.sucres_100g ?? null,
    quantite_saisie_par: ["portions", "poids", "glucides"].includes(a.quantite_saisie_par) && (portion || a.quantite_saisie_par !== "portions")
      ? a.quantite_saisie_par : "poids",
    source_nutritionnelle: a.source_nutritionnelle || "declaration", source_date: a.source_date ?? null,
  };
}

export function nomFichier(appareil, exporteLe, timeZone) {
  const slug = appareil.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "telephone";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(exporteLe)).map((x) => [x.type, x.value]));
  return `clarisense_saisie_${slug}_${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}.csv`;
}

/** Résumé lisible d'une saisie, sans interprétation. */
export function resume(s) {
  const t = TYPES[s.type];
  const nombre = (v) => String(v).replace(".", ",");
  // total calculé à partir des aliments : gardé en précision complète, affiché arrondi au gramme
  const affiche = s.type === "repas" && s.aliments?.length && s.valeur != null ? String(Math.round(s.valeur)) : s.valeur;
  const v = affiche != null ? `${nombre(affiche)}${t.unite ? " " + t.unite : ""}` : null;
  let parts;
  if (s.type === "activite") {
    parts = [s.detail || null, s.fin != null ? `${Math.round((s.fin - s.instant) / 60000)} min` : null,
      s.intensite != null ? `intensité ${s.intensite}/10` : null, s.profil || null];
  } else if (s.type === "repas") {
    parts = [v ? `${v} de glucides` : null, s.detail || null, s.aliments?.length ? resumeAliments(s.aliments) : null];
  } else {
    parts = [v, s.detail || null];
  }
  return [t.libelle, ...parts.filter(Boolean)].join(" · ");
}
