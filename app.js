// ClariSense Saisie : carnet de recherche pour les deux adultes (Android et iPhone).
// L'app ne calcule rien, ne propose rien et n'alerte pas. Les données restent sur le téléphone jusqu'à l'export.
// Seul calcul affiché : glucides d'un aliment = poids × glucides pour 100 g de sa fiche. Aucune dose, aucun conseil.
import { journal, reglages, demanderPersistance } from "./journal.js";
import { genererCsv, nomFichier, resume, local, PRECISIONS, TYPES, MOTIFS, motifsDe, PREVISIBLES, finDe } from "./export.js";
import { totalGlucides, lireCommune, grammes, lier } from "./aliments.js";
import { fiches, ETATS, SOURCES, erreurFiche, provenance, nouvelleFiche, corrigerFiche, alimentDuRepas, migrer, trier, chercher,
  homonyme } from "./fiches.js";
import { lireHeure, instantDe, maintenant } from "./heure.js";
import { brouillon, aGarder } from "./brouillon.js";
import { menus, menuDepuisLignes, lignesDuMenu } from "./menus.js";
import { genererPaquet, nomPaquet, lirePaquet, comparer } from "./paquet.js";
import { habituels, TYPES_HABITUELS, memeHabituel, instantDuJour, dejaNote, saisieDe } from "./habituels.js";
import { photos, SORTES, reduire, enTexte, depuisTexte } from "./photos.js";

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const $ = (id) => document.getElementById(id);
const MIN = 60000;

// D90 : « Nourriture » regroupe Resucrage et Repas (deuxième rangée).
const NOURRITURE = [["resucrage", "Resucrage"], ["repas", "Repas"]];
const GROUPES = [["nourriture", "Nourriture"], ["doigt", "Au doigt"], ["insuline", "Insuline"],
  ["activite", "Activité"], ["note", "Note"]];
const DUREES = [15, 30, 45, 60, 90];
const LIB_MOTIFS = { hypo_ressentie: "Hypo ressentie", alarme: "Alarme", valeur_basse: "Valeur basse (capteur)", au_doigt: "Contrôle au doigt",
  douleur: "Douleur (jambes…)", prevention: "Prévention", autre: "Autre" };
const FAVORIS_MAX = 10;
const PREVU_MAX = 60 * 86400000; // au-delà de 60 jours : sans doute une faute de frappe

let onglet = "noter";
let sousJournal = "journal"; // « Journal » ou « Mes aliments » (D82)
let edition = null; // saisie en cours de correction
let ficheOuverte = null; // fiche aliment en cours d'édition : { b: brouillon, fiche, retour }
let f = formVide();
let repris = null; // brouillon repris au lancement : { commenceLe }
let confirmeJusqua = 0; // bouton « ✓ Enregistré » affiché jusqu'à cet instant

// Heure de l'événement : figée à l'ouverture de l'écran (D76), jamais l'heure du clic sur Enregistrer.
// jour = null : aujourd'hui, ou la veille si l'heure tapée est postérieure à maintenant ; sinon une date choisie.
function formVide() {
  return { groupe: null, lente: null, valeur: "", detail: "", commentaire: "", heure: maintenant(Date.now(), ZONE), jour: null,
    heureTouchee: false, duree: "", finHeure: "", intensite: 0, profil: "", precision: "exacte", motifs: [],
    modeRepas: null, aliments: [], recherche: "", choixOuverts: true, menu: null, menuManquants: [] };
}

const txt = (v) => (v != null ? String(v).replace(".", ",") : "");

function formDe(s) {
  const groupe = { resucrage: "resucrage", glycemie_capillaire: "doigt", insuline_rapide: "insuline", insuline_lente: "insuline",
    repas: "repas", activite: "activite", note: "note" }[s.type];
  const detail = s.type === "repas" && s.aliments?.length;
  return { ...formVide(), groupe, lente: groupe === "insuline" ? s.type === "insuline_lente" : null,
    valeur: detail ? txt(s.totalTape) : txt(s.valeur),
    detail: s.detail || "", commentaire: s.commentaire || "", heure: local(s.instant, ZONE).heure, jour: local(s.instant, ZONE).date,
    heureTouchee: true,
    duree: s.fin != null ? String(Math.round((s.fin - s.instant) / MIN)) : "", intensite: s.intensite || 0, profil: s.profil || "",
    precision: s.precision || "exacte", motifs: motifsDe(s),
    modeRepas: s.type === "repas" ? (detail ? "detail" : "total") : null,
    // chaque aliment garde la copie de fiche enregistrée avec le repas (valeurs du jour du repas)
    aliments: (s.aliments || []).map(ligneDepuisCopie), choixOuverts: false };
}

// ------------------------------------------------------------------ ligne d'aliment liée (D85) : portions ⇄ poids ⇄ glucides
// Ligne = { fiche, portions: [{nom, g}], portion: index | null, par: "poids" | "glucides" | "portions", poids, glucides, nb }.
// Le champ tapé (par) fait foi ; les autres sont calculés et marqués « calculé ». Rien n'est prérempli.
const ligneNeuve = (fiche) => ({ fiche, portions: fiche.portions || [], portion: null, par: "poids", poids: "", glucides: "", nb: "" });
function ligneDepuisCopie(a) {
  const { portion_nom, portion_g, nb_portions, quantite_g, glucides_g, quantite_saisie_par, ...fiche } = a;
  const portions = [...(fiches.parId(fiche.aliment_id)?.portions || [])];
  let portion = null;
  if (portion_nom != null && portion_g != null) {
    portion = portions.findIndex((p) => p.nom === portion_nom && p.g === portion_g);
    if (portion < 0) { portions.push({ nom: portion_nom, g: portion_g }); portion = portions.length - 1; }
  }
  const par = quantite_saisie_par === "portions" && portion == null ? "poids" : quantite_saisie_par || "poids";
  return { fiche, portions, portion, par, poids: txt(quantite_g), glucides: txt(glucides_g), nb: txt(nb_portions) };
}
/** Ancien brouillon (avant D85) : { fiche, quantite }. */
const normaliser = (a) => (a.par ? a : { ...ligneNeuve(a.fiche), poids: a.quantite || "" });
const CHAMP_PAR = { poids: "poids", glucides: "glucides", portions: "nb" };
function calculLigne(a) {
  const portion = a.portion != null ? a.portions[a.portion] : null;
  return { ...lier(a.fiche.glucides_100g, a.par, nombre(a[CHAMP_PAR[a.par]]), portion), portion, par: a.par };
}

function nombre(t) {
  const x = String(t ?? "").trim().replace(",", ".");
  if (x === "") return null;
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
}

/** Aliments du repas tels qu'ils seront enregistrés : copie de la fiche + poids. */
const alimentsSaisis = () => f.aliments.map((a) => alimentDuRepas(a.fiche, calculLigne(a)));

const instantChoisi = (now) => instantDe(f.heure, f.jour, now, ZONE);
/** Durée d'une activité en minutes : heure de fin tapée (même après minuit), sinon durée tapée ; null si inconnue. */
function dureeChoisie() {
  if (f.finHeure.trim()) {
    const a = lireHeure(f.heure), b = lireHeure(f.finHeure);
    if (!a || !b) return null;
    const m = (h) => +h.slice(0, 2) * 60 + +h.slice(3);
    return (m(b) - m(a) + 1440) % 1440 || null;
  }
  return /^\d+$/.test(f.duree.trim()) ? parseInt(f.duree, 10) || null : null;
}
const typeChoisi = () => ({ resucrage: "resucrage", doigt: "glycemie_capillaire", insuline: f.lente ? "insuline_lente" : "insuline_rapide",
  repas: "repas", activite: "activite", note: "note" })[f.groupe];
/** Fin de l'événement choisi (son heure s'il n'a pas de durée). Dans le futur, l'événement est « prévu » (D92). */
function finChoisie(now) {
  const i = instantChoisi(now);
  return i == null ? null : i + (f.groupe === "activite" ? (dureeChoisie() || 0) * MIN : 0);
}
const aVenir = (now) => { const fin = finChoisie(now); return fin != null && fin > now + MIN; };
const fmtHeure = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const fmtJour = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const fmtQuand = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function jourLibelle(ms) {
  const d = local(ms, ZONE).date;
  if (d === local(Date.now(), ZONE).date) return "aujourd'hui";
  if (d === local(Date.now() - 86400000, ZONE).date) return "hier";
  if (d === local(Date.now() + 86400000, ZONE).date) return "demain";
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(ms);
}

function erreurRepas(v) {
  if (!f.modeRepas) return "Choisissez : total en grammes ou détail des aliments.";
  if (f.modeRepas === "total") {
    if (v == null) return f.detail.trim() ? null : "Indiquez les glucides ou le repas.";
    return v < 0 || v > 1000 ? "Glucides du repas en grammes." : null;
  }
  if (!f.aliments.length) return "Ajoutez au moins un aliment, ou choisissez « Total en grammes ».";
  for (const a of alimentsSaisis()) if (a.quantite_g == null || a.quantite_g <= 0 || a.quantite_g > 3000) return `${a.nom} : indiquez les portions, le poids ou les glucides.`;
  if (f.valeur.trim() && (v == null || v < 0 || v > 1000)) return "Total tapé : glucides en grammes.";
  return null;
}

function erreurProduit() {
  const a = alimentsSaisis()[0];
  if (a.glucides_g == null || a.quantite_g == null) return `${a.nom} : indiquez les portions, le poids ou les glucides.`;
  return a.glucides_g > 200 || a.quantite_g > 3000 ? `${a.nom} : quantité trop grande, vérifiez.` : null;
}

function erreur(now) {
  const v = nombre(f.valeur);
  const e = {
    null: "Choisissez un type.",
    nourriture: "Choisissez Resucrage ou Repas.",
    resucrage: f.aliments.length ? erreurProduit()
      : (v == null || v <= 0) && !f.detail.trim() ? "Indiquez les grammes pris ou le produit."
      : f.valeur.trim() && (v == null || v <= 0 || v > 200) ? "Glucides pris en grammes." : null,
    doigt: !/^\d+$/.test(f.valeur.trim()) ? "En mg/dL, nombre entier sans virgule (ex. 105)."
      : v < 20 || v > 600 ? "Valeur entre 20 et 600 mg/dL." : null,
    insuline: f.lente == null ? "Choisissez Rapide ou Lente." : v == null || v <= 0 || v > 100 ? "Dose en UI (ex. 2,5)." : null,
    repas: erreurRepas(v),
    activite: !f.detail.trim() ? "Indiquez l'activité."
      : f.finHeure.trim() && !lireHeure(f.finHeure) ? "Heure de fin en heures et minutes, ex. 12:00."
        : f.finHeure.trim() && dureeChoisie() == null && lireHeure(f.heure) ? "La fin est à la même heure que le début."
          : !f.finHeure.trim() && f.duree.trim() && dureeChoisie() == null ? "Durée en minutes entières, sans virgule." : null,
    note: !f.detail.trim() ? "Écrivez la note." : null,
  }[f.groupe];
  if (e) return e;
  if (instantChoisi(now) == null) return "Heure en heures et minutes, ex. 23:40.";
  if (aVenir(now) && !PREVISIBLES.includes(typeChoisi())) return "L'heure choisie est dans le futur : ceci se note une fois fait.";
  if (instantChoisi(now) > now + PREVU_MAX) return "Date trop lointaine : 60 jours au plus.";
  return null;
}

// ------------------------------------------------------------------ éléments
function el(tag, attrs = {}, ...enfants) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (v !== false && v != null) n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of enfants.flat()) if (c != null && c !== false) n.append(c);
  return n;
}
const puce = (texte, choisie, onclick, attrs = {}) =>
  el("button", { type: "button", class: "puce", "aria-pressed": String(!!choisie), onclick, ...attrs }, texte);
const puces = (...p) => el("div", { class: "puces" }, ...p);
const section = (titre, ...c) => el("div", { class: "section" }, el("div", { class: "titre" }, titre), ...c);
const filtreDecimal = (e) => { const p = e.target.value.replace(/[^0-9.,]/g, ""); if (p !== e.target.value) e.target.value = p; };

function champ(cle, placeholder, { numerique = false, decimal = true, lignes = 1, gros = false } = {}) {
  const attrs = { class: "champ" + (gros ? " gros" : ""), placeholder, "aria-label": placeholder, autocomplete: "off",
    oninput: (e) => {
      // Les champs entiers ne sont jamais réécrits (« 5,5 » ne doit pas devenir 55) : l'erreur s'affiche.
      if (numerique && decimal) filtreDecimal(e);
      f[cle] = e.target.value; majPied();
    } };
  if (numerique) attrs.inputmode = decimal ? "decimal" : "numeric";
  const n = lignes > 1 ? el("textarea", { ...attrs, rows: lignes }) : el("input", { ...attrs, type: "text" });
  n.value = f[cle] ?? "";
  return n;
}

// ------------------------------------------------------------------ écran Noter
function changer(maj) { Object.assign(f, maj); render(); }

function detailsRecents(type, defauts) {
  const l = journal.courantes().filter((s) => s.type === type && s.detail).map((s) => s.detail);
  return [...new Set([...l, ...defauts])].slice(0, 5);
}

const estNourriture = (g) => g === "nourriture" || g === "resucrage" || g === "repas";
/** Changer de type repart d'un formulaire vide, en gardant l'heure choisie. */
const nouveauGroupe = (k) => changer({ ...formVide(), groupe: k, heure: f.heure, jour: f.jour, heureTouchee: f.heureTouchee, precision: f.precision });
const LIB_GROUPE = { nourriture: "Nourriture", resucrage: "Resucrage", repas: "Repas", doigt: "Au doigt", insuline: "Insuline", activite: "Activité", note: "Note" };

function vueNoter() {
  if (ficheOuverte) return vueFiche();
  const g = f.groupe;
  // Correction : le type est verrouillé (changer de type = supprimer puis noter à nouveau).
  const blocs = edition ? [
    el("div", { class: "bandeau-correction", role: "status" },
      el("span", {}, `Correction · ${TYPES[edition.type].libelle} de ${fmtHeure.format(edition.instant)}, ${jourLibelle(edition.instant)}`),
      el("button", { type: "button", class: "bouton-texte", onclick: () => abandonner("journal") }, "Abandonner")),
    el("p", { class: "aide" }, `Noté le ${fmtQuand.format(edition.saisiLe)}`
      + (edition.modifieLe > edition.saisiLe ? `, déjà corrigé le ${fmtQuand.format(edition.modifieLe)}` : "")
      + ". La correction garde l'ancienne version. Pour changer de type, supprimez la saisie et notez-la à nouveau."),
  ] : [
    el("h1", {}, "Noter"),
    repris && f.groupe ? el("div", { class: "en-cours", role: "status" },
      el("span", {}, `Saisie reprise, commencée à ${fmtHeure.format(repris.commenceLe)}. Pas encore enregistrée.`),
      el("button", { type: "button", class: "bouton-texte", onclick: () => effacerSaisie() }, "Effacer")) : null,
    section("Quoi ?", puces(GROUPES.map(([k, lib]) => puce(lib, k === "nourriture" ? estNourriture(g) : g === k, () => {
      if (k === "nourriture" ? !estNourriture(g) : g !== k) nouveauGroupe(k);
    })))),
    estNourriture(g) ? el("div", { class: "sous-groupes" }, puces(NOURRITURE.map(([k, lib]) => puce(lib, g === k, () => { if (g !== k) nouveauGroupe(k); },
      { class: "puce sous-groupe" })))) : null,
    ...(g ? [] : [vueHabituels(), vuePrevus()]), // sous « Quoi ? » : un resucrage de nuit reste au même endroit, tout en haut
  ];

  if (g === "resucrage") blocs.push(...vueResucrage());
  else if (g === "doigt") {
    blocs.push(section("Glycémie au doigt", champ("valeur", "mg/dL", { numerique: true, decimal: false, gros: true })));
  } else if (g === "insuline") {
    blocs.push(section("Quelle insuline ?", puces(puce("Rapide", f.lente === false, () => changer({ lente: false })), puce("Lente", f.lente === true, () => changer({ lente: true })))),
      section("Dose administrée", champ("valeur", "UI", { numerique: true, gros: true })));
  } else if (g === "repas") blocs.push(...vueRepas());
  else if (g === "activite") {
    blocs.push(
      section("Activité", puces(detailsRecents("activite", ["Danse", "Récréation", "Vélo"]).map((d) => puce(d, f.detail === d, () => changer({ detail: d })))),
        champ("detail", "Activité")),
      sectionHeure("Début"),
      section("Fin (facultatif)",
        el("div", { class: "fin-ligne" }, champFin(), el("span", { class: "aide", id: "fin-duree" })),
        el("p", { class: "discret" }, "Ou la durée en minutes :"),
        puces(DUREES.map((m) => puce(String(m), !f.finHeure && f.duree === String(m), () => changer({ duree: String(m), finHeure: "" })))),
        champDuree()),
      section("Intensité ressentie, de 1 à 10", puces(Array.from({ length: 10 }, (_, i) => i + 1).map((i) =>
        puce(String(i), f.intensite === i, () => changer({ intensite: f.intensite === i ? 0 : i }))))),
      section("Effort", puces(
        puce("Constant", f.profil === "constant", () => changer({ profil: f.profil === "constant" ? "" : "constant" })),
        puce("Intermittent", f.profil === "intermittent", () => changer({ profil: f.profil === "intermittent" ? "" : "intermittent" })))));
  } else if (g === "note") {
    blocs.push(section("Note", champ("detail", "Ce qui s'est passé", { lignes: 3 })));
  }

  if (g !== "activite") blocs.push(sectionHeure("Quand ?"));
  if (g && g !== "note") blocs.push(section("Commentaire", champ("commentaire", "Facultatif", { lignes: 2 })));
  if (!edition && TYPES_HABITUELS.includes(typeChoisi())) blocs.push(el("button", { type: "button", class: "bouton-texte", id: "ajouter-habituel",
    onclick: ajouterHabituel }, "☆ Ajouter aux habituels (à cocher chaque jour)"));
  return blocs;
}

/** Heure de fin d'une activité (8 h → 12 h) : remplace la durée. */
function champFin() {
  const n = el("input", { type: "text", id: "champ-fin", class: "cs-heure__champ", inputmode: "numeric", autocomplete: "off", maxlength: "5",
    placeholder: "--:--", "aria-label": "Heure de fin, heures et minutes",
    oninput: (e) => { f.finHeure = e.target.value; f.duree = ""; const d = $("champ-duree"); if (d) d.value = ""; majPied(); },
    onchange: (e) => { const h = lireHeure(e.target.value); if (h) { f.finHeure = h; e.target.value = h; } render(); } });
  n.value = f.finHeure;
  return n;
}
function champDuree() {
  const n = champ("duree", "Autre durée, vide si inconnue", { numerique: true, decimal: false });
  n.id = "champ-duree";
  n.addEventListener("input", () => { f.finHeure = ""; $("champ-fin").value = ""; majPied(); });
  return n;
}

// ------------------------------------------------------------------ habituels et événements prévus (D92)
const libelleHabituel = (h) => [TYPES[h.type].libelle, h.valeur != null ? `${txt(h.valeur)} UI` : null, h.detail || null,
  h.duree ? `${h.duree} min` : null].filter(Boolean).join(" · ");
const statutA = (fin, now) => (fin > now + MIN ? "prevu" : "fait");
const quandTexte = (ms) => `${jourLibelle(ms)} ${fmtHeure.format(ms)}`;

function ajouterHabituel() {
  const now = Date.now();
  const e = erreur(now);
  if (e) { alert(`Remplissez d'abord la saisie. ${e}`); return; }
  const type = typeChoisi();
  const h = { id: crypto.randomUUID(), type, heure: lireHeure(f.heure), valeur: type === "activite" ? null : nombre(f.valeur),
    detail: f.detail.trim(), duree: type === "activite" ? dureeChoisie() : null, profil: type === "activite" ? f.profil : "" };
  if (habituels.tous().some((x) => memeHabituel(x, h))) { snackbar("Déjà dans les habituels", () => {}, "OK", 4000); return; }
  if (!confirm(`Ajouter aux habituels : ${libelleHabituel(h)} à ${h.heure} ?\n\nRien ne sera noté tout seul : vous le cocherez chaque jour. La saisie en cours reste à enregistrer.`)) return;
  habituels.ajouter(h);
  snackbar(`Habituel ajouté · ${libelleHabituel(h)} à ${h.heure}`, () => { habituels.retirer(h.id); render(); });
}

function vueHabituels() {
  const l = habituels.tous();
  if (!l.length) return null;
  const now = Date.now();
  const saisies = journal.courantes();
  return section("Habituels du jour", ...l.map((h) => {
    const i = instantDuJour(h, now, ZONE);
    const s = dejaNote(h, saisies, i);
    const etat = !s ? `à cocher · ${quandTexte(i)}` : s.statut === "prevu" ? `prévu · ${quandTexte(s.instant)}, à confirmer après` : `noté · ${quandTexte(s.instant)}`;
    return el("div", { class: "habituel" },
      el("button", { type: "button", class: "case", "aria-pressed": String(!!s), disabled: !!s, onclick: () => cocherHabituel(h, i) },
        el("span", { class: "case-coche", "aria-hidden": "true" }, !s ? "" : s.statut === "prevu" ? "…" : "✓"),
        el("span", {}, el("b", {}, libelleHabituel(h)), el("span", { class: "sous" }, etat))),
      el("button", { type: "button", class: "suppr", "aria-label": `Retirer des habituels : ${libelleHabituel(h)}`, onclick: () => {
        if (confirm(`Retirer « ${libelleHabituel(h)} à ${h.heure} » des habituels ? Ce qui est déjà noté ne change pas.`)) { habituels.retirer(h.id); render(); } } }, "✕"));
  }));
}
function cocherHabituel(h, i) {
  const now = Date.now();
  const s = saisieDe(h, i, crypto.randomUUID(), now);
  s.statut = statutA(finDe(s), now);
  // une touche par erreur ne doit pas noter une dose : toujours une question
  if (!confirm(s.statut === "prevu" ? `Prévoir : ${libelleHabituel(h)}, ${quandTexte(i)} ?\n\nCe n'est pas encore noté comme fait : vous le confirmerez ensuite.`
    : `Noter comme fait : ${libelleHabituel(h)}, ${quandTexte(i)} ?`)) return;
  const v = journal.enregistrer(s);
  render();
  snackbar(`${s.statut === "prevu" ? "Prévu" : "Enregistré"} · ${resume(s)}`, () => { journal.supprimer(v); render(); });
}

const prevus = () => journal.courantes().filter((s) => s.statut === "prevu").sort((a, b) => a.instant - b.instant);
function vuePrevus() {
  const now = Date.now();
  const l = prevus();
  if (!l.length) return null;
  const passe = l.filter((s) => finDe(s) <= now + MIN), futur = l.filter((s) => finDe(s) > now + MIN);
  const ligne = (s, fini) => el("div", { class: "prevu" },
    el("div", {}, el("b", {}, resume(s)), el("div", { class: "sous" }, quandTexte(s.instant) + (s.fin != null ? ` → ${fmtHeure.format(s.fin)}` : ""))),
    el("div", { class: "prevu-actions" },
      fini ? el("button", { type: "button", class: "puce", onclick: () => confirmerPrevu(s) }, "✓ Fait comme prévu") : null,
      el("button", { type: "button", class: "puce", onclick: () => corrigerSaisie(s) }, "Modifier"),
      el("button", { type: "button", class: "puce", onclick: () => supprimer(s) }, fini ? "Pas fait" : "Retirer")));
  return el("div", {},
    passe.length ? section("À confirmer", ...passe.map((s) => ligne(s, true))) : null,
    futur.length ? section("Prévu", ...futur.map((s) => ligne(s, false))) : null);
}
function confirmerPrevu(s) {
  const now = Date.now();
  journal.enregistrer({ ...s, statut: "fait", confirmeLe: now, modifieLe: now });
  render();
  snackbar(`Confirmé · ${resume(s)}`, () => { journal.restaurer(s); render(); });
}

/** Efface toute la saisie en cours ; « Annuler » la ramène. */
function effacerSaisie() {
  const avant = f;
  abandonner("noter");
  snackbar("Saisie effacée", () => { f = avant; render(); });
}

// Resucrage (D81, D82) : pas de quantités génériques. « Déjà noté » dans une rangée de hauteur fixe, toujours au même
// endroit (même vide), puis les grammes réellement pris. Le motif est facultatif et ne bloque jamais.
// D85 : rangée fixe des produits de resucrage (fiches marquées), puis portions ⇄ poids ⇄ glucides du produit.
// Sans produit choisi : glucides et produit tapés à la main, comme avant.
function vueResucrage() {
  const produits = trier(fiches.toutes()).filter((x) => x.resucrage);
  const choisi = f.aliments[0]?.fiche.aliment_id;
  const choisir = (x) => changer(choisi === x.aliment_id ? { aliments: [], detail: "" } : { aliments: [ligneNeuve(x)], detail: x.nom, valeur: "" });
  return [
    section("Produit donné",
      el("div", { class: "rangee-fixe produits" }, produits.length
        ? produits.map((x) => puce(x.nom, choisi === x.aliment_id, () => choisir(x), { class: "puce produit" }))
        : el("span", { class: "discret" }, "Aucun produit de resucrage : créez-en un, ou tapez les grammes ci-dessous.")),
      el("button", { type: "button", class: "bouton-texte", onclick: () => ouvrirFiche(null, { onglet: "noter", resucrage: true }) }, "+ Nouveau produit")),
    ...(f.aliments.length ? [section("Quantité donnée", ligneAliment(f.aliments[0], 0))] : [
      section("GDG réellement pris (grammes de glucides)", champ("valeur", "g de glucides", { numerique: true, gros: true })),
      section("Produit (facultatif)", champ("detail", "Produit"))]),
    section("Pourquoi ? (facultatif, plusieurs choix possibles)", puces(MOTIFS.map((m) => puce(LIB_MOTIFS[m], f.motifs.includes(m),
      () => changer({ motifs: f.motifs.includes(m) ? f.motifs.filter((x) => x !== m) : [...f.motifs, m] }))))),
  ];
}

// Champ hh:mm (composant cs-heure de la charte) : on tape l'heure, « Maintenant » la remet à l'heure actuelle.
function sectionHeure(titre) {
  const now = Date.now();
  const hier = local(now - 86400000, ZONE).date;
  const auj = local(now, ZONE).date;
  const demain = local(now + 86400000, ZONE).date;
  const autreJour = f.jour != null && ![hier, auj, demain].includes(f.jour);
  const prevoir = !f.groupe || PREVISIBLES.includes(typeChoisi());
  const champHeure = el("input", { type: "text", id: "champ-heure", class: "cs-heure__champ", inputmode: "numeric", autocomplete: "off",
    maxlength: "5", "aria-label": `${titre} heure et minutes`,
    oninput: (e) => { f.heure = e.target.value; f.heureTouchee = true; majPied(); },
    onchange: (e) => { const h = lireHeure(e.target.value); if (h) { f.heure = h; e.target.value = h; } majPied(); } });
  champHeure.value = f.heure;
  return section(titre,
    el("div", { class: "cs-heure" },
      el("div", { class: "cs-heure__ligne" }, champHeure,
        el("button", { type: "button", class: "puce", onclick: () => changer({ heure: maintenant(Date.now(), ZONE), jour: null, heureTouchee: true }) }, "Maintenant"))),
    puces(
      puce("Hier", f.jour === hier, () => changer({ jour: f.jour === hier ? null : hier })),
      puce("Aujourd'hui", f.jour === auj, () => changer({ jour: f.jour === auj ? null : auj })),
      prevoir ? puce("Demain", f.jour === demain, () => changer({ jour: f.jour === demain ? null : demain })) : null,
      puce("Autre jour…", autreJour, () => changer({ jour: autreJour ? null : local(now - 2 * 86400000, ZONE).date })),
    ),
    autreJour ? el("input", { type: "date", class: "champ", "aria-label": "Jour", max: prevoir ? local(now + PREVU_MAX, ZONE).date : auj, value: f.jour,
      oninput: (e) => { f.jour = e.target.value || null; majPied(); } }) : null,
    el("div", { class: "precision" }, puces(Object.entries(PRECISIONS).map(([k, lib]) => puce(lib, f.precision === k, () => changer({ precision: k }))))),
    el("p", { class: "aide", id: "pour" }));
}

// ------------------------------------------------------------------ repas (D81, D82)
// Base commune (lecture seule) : publiée avec l'app, gardée sur le téléphone pour fonctionner hors connexion.
const CLE_COMMUNE = "clarisense.bibliotheque_commune.v1";
function docCommune() { try { return JSON.parse(localStorage.getItem(CLE_COMMUNE) || "null"); } catch { return null; } }
const commune = () => lireCommune(docCommune());
async function chargerCommune() {
  try {
    const r = await fetch("bibliotheque.json", { cache: "no-cache" });
    if (!r.ok) return;
    const doc = await r.json();
    if (!lireCommune(doc).length) return;
    localStorage.setItem(CLE_COMMUNE, JSON.stringify(doc));
  } catch { /* hors connexion : on garde la copie locale */ }
}

/** Un aliment de la base commune devient une fiche du téléphone au premier usage (source : base commune). */
function ficheDepuisCommune(c) {
  const date = String(docCommune()?.genere_le || "").slice(0, 10);
  return fiches.enregistrer(nouvelleFiche({ nom: c.nom, glucides_100g: c.glucides_100g, sucres_100g: c.sucres_100g,
    source_nutritionnelle: "base_commune", source_date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null }, crypto.randomUUID(), Date.now()));
}

function ajouterAliment(fiche) {
  f.aliments.push(ligneNeuve(fiche));
  f.recherche = ""; f.choixOuverts = false;
  render();
  const champs = document.querySelectorAll(".aliment .poids");
  champs[champs.length - 1]?.focus();
}

// Menus habituels (D90) : rangée en tête du repas ; choisir un menu remplit le détail, tout reste modifiable.
function sectionMenus() {
  const l = menus.tous();
  return section("Menus habituels",
    l.length ? puces(l.map((m) => puce(m.nom, f.menu === m.id, () => choisirMenu(m))))
      : el("p", { class: "discret" }, "Aucun menu : notez un repas aliment par aliment, puis « Enregistrer comme menu habituel »."));
}
function choisirMenu(m) {
  if (f.aliments.length && f.menu !== m.id && !confirm(`Remplacer les aliments déjà notés par le menu « ${m.nom} » ?`)) return;
  const { lignes, manquants } = lignesDuMenu(m, (id) => fiches.parId(id));
  f.aliments = lignes.map(({ fiche, portion, par, valeur }) => ({ ...ligneNeuve(fiche), portion, par, [CHAMP_PAR[par]]: valeur != null ? txt(valeur) : "" }));
  f.menu = m.id; f.modeRepas = "detail"; f.choixOuverts = false;
  if (!f.detail.trim()) f.detail = m.nom;
  f.menuManquants = manquants;
  render();
}
function enregistrerMenu() {
  const actuel = f.menu ? menus.tous().find((m) => m.id === f.menu) : null;
  const nom = (prompt("Nom du menu habituel (ex. Petit-déj habituel) :", actuel?.nom || f.detail.trim()) || "").trim();
  if (!nom) return;
  const existe = menus.parNom(nom);
  if (existe && existe.id !== actuel?.id && !confirm(`Un menu « ${existe.nom} » existe déjà. Le remplacer ?`)) return;
  const lignes = f.aliments.map((a) => ({ ...a, valeur: nombre(a[CHAMP_PAR[a.par]]) }));
  const m = menus.enregistrer(menuDepuisLignes(nom, lignes, existe?.id || actuel?.id || crypto.randomUUID(), Date.now()));
  f.menu = m.id; render();
  snackbar(`Menu « ${m.nom} » enregistré`, () => {}, "OK", 4000);
}

function vueRepas() {
  const v = nombre(f.valeur);
  const blocs = [sectionMenus(), section("Comment noter ce repas ?", puces(
    puce("Total en grammes", f.modeRepas === "total", () => changer({ modeRepas: "total" })),
    puce("Détail des aliments", f.modeRepas === "detail", () => changer({ modeRepas: "detail", choixOuverts: !f.aliments.length }))))];
  if (f.modeRepas === "total") {
    blocs.push(section("GDG du repas (grammes de glucides)", champ("valeur", "g de glucides", { numerique: true, gros: true })));
    // rien ne se perd en silence : le détail déjà commencé est signalé
    const n = f.aliments.length;
    if (n) blocs.push(el("p", { class: "signal" }, (n === 1 ? "1 aliment détaillé ne sera pas enregistré" : `${n} aliments détaillés ne seront pas enregistrés`)
      + " avec ce choix. Revenez au détail pour les garder."));
  } else if (f.modeRepas === "detail") {
    if (v != null) blocs.push(el("p", { class: "aide" }, `Total tapé : ${txt(v)} g. Il est gardé à côté du détail ; le total retenu est la somme des aliments.`));
    const menu = f.menu ? menus.tous().find((m) => m.id === f.menu) : null;
    blocs.push(section("Aliments",
      menu ? el("p", { class: "signal" }, `Quantités du menu « ${menu.nom} » : vérifiez-les et changez ce qui a été vraiment mangé.`
        + (f.menuManquants?.length ? ` Sans fiche, non repris : ${f.menuManquants.join(", ")}.` : "")) : null,
      ...f.aliments.map(ligneAliment), choixAliments(),
      f.aliments.length ? el("button", { type: "button", class: "bouton-texte", onclick: enregistrerMenu },
        menu ? `Mettre à jour le menu « ${menu.nom} »` : "Enregistrer comme menu habituel") : null));
  }
  blocs.push(section("Repas", champ("detail", "Ex. goûter, pâtes + compote (facultatif)")));
  return blocs;
}

function ligneAliment(a0, i) {
  const a = (f.aliments[i] = normaliser(a0));
  const fiche = a.fiche;
  const portion = a.portion != null ? a.portions[a.portion] : null;
  const saisir = (par) => (e) => { filtreDecimal(e); a.par = par; a[CHAMP_PAR[par]] = e.target.value; majPied(); };
  const boite = (par, libelle, unite) => el("label", { class: "lie", id: `alim-${i}-${par}-boite` },
    el("span", { class: "lie-titre" }, libelle),
    el("span", { class: "lie-ligne" }, el("input", { type: "text", class: "champ lie-champ" + (par === "poids" ? " poids" : ""), inputmode: "decimal",
      autocomplete: "off", id: `alim-${i}-${par}`, "aria-label": `${libelle} de ${fiche.nom}`, value: a[CHAMP_PAR[par]], oninput: saisir(par) }), unite),
    el("span", { class: "lie-etat", id: `alim-${i}-${par}-etat` }));
  const choisirPortion = (k) => {
    if (a.portion === k) { // portion retirée : le poids calculé devient la saisie
      const c = calculLigne(a); a.portion = null;
      if (a.par === "portions") { a.par = "poids"; a.poids = c.quantite_g != null ? txt(c.quantite_g) : ""; }
    } else a.portion = k;
    render();
  };
  const nbPuce = (lib, v) => puce(lib, a.par === "portions" && nombre(a.nb) === v, () => { a.par = "portions"; a.nb = txt(v); render(); });
  return el("div", { class: "aliment" },
    el("div", { class: "aliment-haut" },
      el("button", { type: "button", class: "nom-aliment", "aria-label": `Fiche de ${fiche.nom}`,
        onclick: () => ouvrirFiche(fiches.parId(fiche.aliment_id) || fiche, { onglet: "noter", index: i }) }, fiche.nom, el("span", { "aria-hidden": "true" }, " ›")),
      el("button", { type: "button", class: "suppr", "aria-label": `Retirer ${fiche.nom}`, onclick: () => {
        f.aliments.splice(i, 1); f.choixOuverts = !f.aliments.length || f.choixOuverts;
        if (f.groupe === "resucrage") f.detail = "";
        render(); } }, "✕")),
    a.portions.length ? puces(a.portions.map((p, k) => puce(`${p.nom} · ${txt(p.g)} g`, a.portion === k, () => choisirPortion(k)))) : null,
    portion ? el("div", { class: "lie-portions" }, puces(nbPuce("½", 0.5), nbPuce("1", 1), nbPuce("2", 2)),
      boite("portions", `Nombre (${portion.nom})`, "")) : null,
    el("div", { class: "lie-paire" }, boite("poids", "Poids", "g"), el("span", { class: "lie-fleche", "aria-hidden": "true" }, "⇄"), boite("glucides", "GDG", "g")),
    el("p", { class: "equivalence", id: `alim-${i}-eq` }),
    el("div", { class: "provenance" }, `${txt(fiche.glucides_100g)} g de glucides /100 g · ${provenance(fiche)}`));
}

const affiche = { poids: (c) => c.quantite_g, glucides: (c) => c.glucides_g, portions: (c) => c.nb_portions };
const fmtNb = (x) => String(Number(x.toFixed(2))).replace(".", ",");
/** Met à jour les champs calculés d'une ligne sans toucher au champ que le parent est en train de taper. */
function majLiee(a, i) {
  const c = calculLigne(a);
  for (const par of ["poids", "glucides", "portions"]) {
    const n = $(`alim-${i}-${par}`); if (!n) continue;
    const source = a.par === par;
    $(`alim-${i}-${par}-boite`).classList.toggle("calcule", !source);
    $(`alim-${i}-${par}-etat`).textContent = source ? (nombre(a[CHAMP_PAR[par]]) != null ? "tapé" : "") : affiche[par](c) != null ? "calculé" : "";
    if (!source) { const v = affiche[par](c); n.value = v == null ? "" : par === "portions" ? fmtNb(v) : grammes(v); }
  }
  const eq = $(`alim-${i}-eq`);
  if (eq) eq.textContent = c.quantite_g != null
    ? `${c.portion ? `${fmtNb(c.nb_portions)} ${c.portion.nom} = ` : ""}${grammes(c.quantite_g)} g de ${a.fiche.nom} = ${grammes(c.glucides_g)} g de glucides (GDG)` : "";
}

// Choix d'un aliment : 10 favoris au plus, puis la recherche. Replié dès qu'un aliment est ajouté.
function choixAliments() {
  if (!f.choixOuverts && f.aliments.length) {
    return el("button", { type: "button", class: "bouton-texte", onclick: () => { f.choixOuverts = true; render(); $("recherche")?.focus(); } }, "+ Ajouter un aliment");
  }
  const deja = new Set(f.aliments.map((a) => a.fiche.aliment_id));
  const favs = trier(fiches.toutes()).filter((x) => x.favori && x.repas !== false && !deja.has(x.aliment_id)).slice(0, FAVORIS_MAX);
  return el("div", { class: "choix-aliments" },
    favs.length ? puces(favs.map((x) => puce(`★ ${x.nom}`, false, () => ajouterAliment(x)))) : null,
    el("input", { type: "search", id: "recherche", class: "champ", placeholder: "Chercher un aliment", "aria-label": "Chercher un aliment",
      autocomplete: "off", value: f.recherche, oninput: (e) => { f.recherche = e.target.value; majResultats(); } }),
    el("div", { id: "resultats", class: "resultats" }, resultats()));
}

function resultats() {
  const q = f.recherche.trim();
  if (!q) return [];
  const deja = new Set(f.aliments.map((a) => a.fiche.aliment_id));
  const l = chercher(fiches.toutes(), commune(), q).filter((x) => x.commune || !deja.has(x.aliment_id));
  const existe = homonyme(fiches.toutes(), q);
  return [
    ...l.map((x) => el("button", { type: "button", class: "resultat", onclick: () => ajouterAliment(x.commune ? ficheDepuisCommune(x) : x) },
      el("span", {}, x.nom), el("span", { class: "provenance" }, `${txt(x.glucides_100g)} g /100 g · ${x.commune ? "base commune" : provenance(x)}`))),
    existe ? null : el("button", { type: "button", class: "resultat nouveau", onclick: () => ouvrirFiche(null, { onglet: "noter", ajouter: true }, q) },
      el("span", {}, `Nouvel aliment « ${q} »`), el("span", { class: "provenance" }, "créer sa fiche (glucides de l'étiquette)")),
  ].filter(Boolean);
}
function majResultats() { const r = $("resultats"); if (r) r.replaceChildren(...resultats()); }

function majAliments() {
  if (f.groupe !== "repas" && f.groupe !== "resucrage") return;
  f.aliments.forEach((a, i) => { if (a.par) majLiee(a, i); });
}

// ------------------------------------------------------------------ fiche aliment (D81) : la seule place où l'on change ses valeurs
function ouvrirFiche(fiche, retour, nom = "") {
  const aujourdHui = local(Date.now(), ZONE).date;
  ficheOuverte = { fiche, retour, erreur: "",
    b: fiche ? { id: fiche.aliment_id, nom: fiche.nom, glucides: txt(fiche.glucides_100g), sucres: txt(fiche.sucres_100g), etat: fiche.etat_preparation,
      source: fiche.source_nutritionnelle, date: fiche.source_date || "", favori: !!fiche.favori,
      portions: (fiche.portions || []).map((p) => ({ nom: p.nom, g: txt(p.g) })), resucrage: !!fiche.resucrage, repas: fiche.repas !== false }
      : { id: crypto.randomUUID(), nom, glucides: "", sucres: "", etat: "inconnu", source: "etiquette", date: aujourdHui, favori: false,
        portions: [], resucrage: !!retour.resucrage, repas: !retour.resucrage } };
  render(); $("ecran").scrollTop = 0;
}
function fermerFiche() {
  const retour = ficheOuverte.retour;
  ficheOuverte = null;
  onglet = retour.onglet; render();
}
function brouillonVersChamps(b) {
  return { nom: b.nom.trim(), glucides_100g: nombre(b.glucides), sucres_100g: nombre(b.sucres), etat_preparation: b.etat,
    source_nutritionnelle: b.source, source_date: b.source === "declaration" ? null : b.date || null, favori: b.favori,
    portions: (b.portions || []).filter((p) => p.nom.trim() || p.g.trim()).map((p) => ({ nom: p.nom.trim(), g: nombre(p.g) })),
    resucrage: !!b.resucrage, repas: b.repas !== false };
}
function enregistrerFiche() {
  const { fiche, b, retour } = ficheOuverte;
  const champs = brouillonVersChamps(b);
  const e = erreurFiche(champs) || (!champs.repas && !champs.resucrage ? "Cochez Aliment, Resucrage, ou les deux." : null) || (homonyme(fiches.toutes(), champs.nom, fiche?.aliment_id) ? "Un aliment porte déjà ce nom dans « Mes aliments »." : null);
  if (e) { ficheOuverte.erreur = e; render(); return; }
  const now = Date.now();
  const actuelle = fiche ? fiches.parId(fiche.aliment_id) : null;
  const nouvelle = fiches.enregistrer(actuelle ? corrigerFiche(actuelle, champs, now) : nouvelleFiche(champs, b.id || crypto.randomUUID(), now));
  if (retour.index != null && f.aliments[retour.index]) { // le repas prend la fiche corrigée et ses portions
    const a = f.aliments[retour.index];
    const p = a.portion != null ? a.portions[a.portion] : null;
    a.fiche = nouvelle; a.portions = nouvelle.portions || [];
    a.portion = p ? a.portions.findIndex((x) => x.nom === p.nom && x.g === p.g) : null;
    if (a.portion != null && a.portion < 0) { a.portion = null; if (a.par === "portions") { a.par = "poids"; a.nb = ""; } }
  }
  if (retour.ajouter) { f.aliments.push(ligneNeuve(nouvelle)); f.recherche = ""; f.choixOuverts = false; }
  if (retour.resucrage && f.groupe === "resucrage") { f.aliments = [ligneNeuve(nouvelle)]; f.detail = nouvelle.nom; f.valeur = ""; }
  fermerFiche();
}

function vueFiche() {
  const { fiche, b } = ficheOuverte;
  const maj = (k) => (e) => { if (k !== "nom") filtreDecimal(e); b[k] = e.target.value; garderBrouillon(); };
  const changerB = (m) => { Object.assign(b, m); render(); };
  const entree = (k, placeholder, numerique) => {
    const n = el("input", { type: "text", class: "champ" + (k === "nom" ? " gros" : ""), placeholder, "aria-label": placeholder, autocomplete: "off",
      ...(numerique ? { inputmode: "decimal" } : {}), oninput: maj(k) });
    n.value = b[k]; return n;
  };
  return [
    el("h1", {}, fiche ? "Fiche aliment" : "Nouvel aliment"),
    fiche ? el("p", { class: "aide" }, `Version ${fiche.fiche_version}. Corriger une valeur crée une nouvelle version ; les repas déjà notés gardent les valeurs d'avant.`) : null,
    section("Nom", entree("nom", "Nom de l'aliment", false)),
    section("À utiliser pour", puces(puce("Aliment", b.repas !== false, () => changerB({ repas: b.repas === false })),
      puce("Resucrage", !!b.resucrage, () => changerB({ resucrage: !b.resucrage }))),
    el("p", { class: "discret" }, "Les deux si besoin. Resucrage : proposé en tête de l'écran Resucrage.")),
    sectionPhotos(b.id),
    section("Glucides pour 100 g", entree("glucides", "g pour 100 g", true)),
    section("Dont sucres pour 100 g (facultatif)", entree("sucres", "g pour 100 g", true)),
    el("p", { class: "discret" }, "Sur l'étiquette, colonne « pour 100 g » : la ligne « Glucides » (pas « dont sucres », pas « fibres »). "
      + "C'est elle qui donne les GDG, les grammes de glucides affichés partout dans l'app. Sa ligne « dont sucres » va dans le champ suivant."),
    section("État", puces(Object.entries(ETATS).map(([k, lib]) => puce(lib, b.etat === k, () => changerB({ etat: k }))))),
    section("D'où viennent ces valeurs ?", puces(Object.entries(SOURCES)
      .filter(([k]) => k !== "base_commune" || b.source === "base_commune")
      .map(([k, lib]) => puce(lib, b.source === k, () => changerB({ source: k, date: k === "declaration" ? "" : b.date || local(Date.now(), ZONE).date }))))),
    b.source !== "declaration" ? section("Date de la source", el("input", { type: "date", class: "champ", "aria-label": "Date de la source",
      max: local(Date.now(), ZONE).date, value: b.date, oninput: (e) => { b.date = e.target.value; garderBrouillon(); } })) : null,
    section("Portions de l'emballage (facultatif)",
      el("p", { class: "aide" }, "Le poids d'un pot, d'une pâte, d'une bouteille… lu sur l'emballage : plus besoin de peser."),
      ...(b.portions || []).map((p, k) => el("div", { class: "portion-ligne" },
        el("input", { type: "text", class: "champ", placeholder: "pot, pâte…", "aria-label": `Nom de la portion ${k + 1}`, autocomplete: "off",
          value: p.nom, oninput: (e) => { p.nom = e.target.value; garderBrouillon(); } }),
        el("input", { type: "text", class: "champ portion-g", placeholder: "g", inputmode: "decimal", "aria-label": `Poids de la portion ${k + 1} en grammes`,
          autocomplete: "off", value: p.g, oninput: (e) => { filtreDecimal(e); p.g = e.target.value; garderBrouillon(); } }),
        el("span", {}, "g"),
        el("button", { type: "button", class: "suppr", "aria-label": `Retirer la portion ${k + 1}`, onclick: () => { b.portions.splice(k, 1); render(); } }, "✕"))),
      el("button", { type: "button", class: "bouton-texte", onclick: () => { b.portions = [...(b.portions || []), { nom: "", g: "" }]; render(); } }, "+ Ajouter une portion")),
    section("Favori", puces(puce("★ Favori", b.favori, () => changerB({ favori: !b.favori })))),
    ficheOuverte.erreur ? el("p", { class: "signal", role: "alert" }, ficheOuverte.erreur) : null,
    el("div", { class: "actions-fiche" },
      el("button", { type: "button", class: "bouton-principal", onclick: enregistrerFiche }, "Enregistrer la fiche"),
      el("button", { type: "button", class: "bouton-texte", onclick: () => { oublierPhotosSansFiche(b.id); fermerFiche(); } }, "Annuler")),
    fiche && !fiche.masquee && fiches.parId(fiche.aliment_id) ? el("button", { type: "button", class: "bouton-texte",
      onclick: () => { fiches.enregistrer(corrigerFiche(fiches.parId(fiche.aliment_id), { masquee: true }, Date.now())); fermerFiche(); } },
    "Masquer cet aliment (doublon, faute de frappe)") : null,
  ];
}

// ------------------------------------------------------------------ photos d'une fiche (D85, D92)
const urls = new Map(); // « id|sorte » → adresse locale de la photo
const oublierUrl = (k) => { URL.revokeObjectURL(urls.get(k)); urls.delete(k); };
async function urlPhoto(id, sorte) {
  const k = `${id}|${sorte}`;
  if (!urls.has(k)) { const b = await photos.lire(id, sorte); if (b && !urls.has(k)) urls.set(k, URL.createObjectURL(b)); }
  return urls.get(k) || null;
}
function sectionPhotos(id) {
  const zone = el("div", { class: "photos" });
  const remplir = async () => {
    const cases = await Promise.all(Object.entries(SORTES).map(async ([sorte, lib]) => {
      const url = await urlPhoto(id, sorte);
      const choix = el("input", { type: "file", accept: "image/*", hidden: true, "data-sorte": sorte, onchange: async (e) => {
        const fichier = e.target.files?.[0]; if (!fichier) return;
        try { await photos.ecrire(id, sorte, await reduire(fichier)); oublierUrl(`${id}|${sorte}`); await remplir(); }
        catch (x) { alert(x.message || "La photo n'a pas pu être gardée."); }
      } });
      return el("div", { class: "photo-case" }, choix,
        url ? el("button", { type: "button", class: "photo-vue", "aria-label": `Agrandir : ${lib}`, onclick: () => voirPhoto(url, lib) }, el("img", { src: url, alt: lib }))
          : el("button", { type: "button", class: "photo-vide", onclick: () => choix.click() }, `📷 ${lib}`),
        url ? el("div", { class: "photo-actions" }, el("span", {}, lib),
          el("button", { type: "button", class: "bouton-texte", onclick: () => choix.click() }, "Remplacer"),
          el("button", { type: "button", class: "bouton-texte", onclick: async () => {
            if (!confirm(`Supprimer la photo « ${lib} » ?`)) return;
            await photos.effacer(id, sorte); oublierUrl(`${id}|${sorte}`); remplir(); } }, "Supprimer")) : null);
    }));
    zone.replaceChildren(...cases);
  };
  remplir().catch(() => zone.replaceChildren(el("p", { class: "discret" }, "Les photos ne sont pas disponibles sur ce téléphone.")));
  return section("Photos (facultatif)", zone, el("p", { class: "discret" }, "Cadrez l'emballage seulement. La photo est gardée tout de suite, sur ce téléphone ; "
    + "elle ne part que dans la sauvegarde des aliments."));
}
function voirPhoto(url, lib) {
  const i = $("photo-grande"); i.src = url; i.alt = lib;
  $("dialogue-photo").showModal();
}
/** Photos d'une fiche jamais enregistrée (création annulée) : supprimées. Celles des fiches existantes ne bougent pas. */
async function oublierPhotosSansFiche(id = null) {
  try {
    const connus = new Set(fiches.toutes().map((x) => x.aliment_id));
    if (!id && !connus.size) return; // fiches illisibles ou absentes : ne rien effacer
    if (!id && ficheOuverte) connus.add(ficheOuverte.b.id);
    for (const p of await photos.liste()) if (!connus.has(p.aliment_id) && (!id || id === p.aliment_id)) {
      await photos.effacer(p.aliment_id, p.sorte); oublierUrl(`${p.aliment_id}|${p.sorte}`); }
  } catch { /* stockage des photos indisponible */ }
}

// ------------------------------------------------------------------ pied fixe : total du repas et heure (D81)
function majPied() {
  const now = Date.now();
  majAliments();
  const e = erreur(now);
  $("erreur").textContent = f.groupe ? e || "" : "";
  const bouton = $("enregistrer");
  const i = instantChoisi(now);
  const quand = i != null ? `${f.precision !== "exacte" ? "≈ " : ""}${jourLibelle(i) === "aujourd'hui" ? "" : jourLibelle(i) + " "}${fmtHeure.format(i)}` : "";
  // Trois états bien distincts : à compléter (gris, pointillé), prêt (rose), enregistré (✓, 3 s).
  if (now < confirmeJusqua && !f.groupe) {
    bouton.disabled = true; bouton.dataset.etat = "enregistre"; bouton.textContent = "✓ Enregistré";
  } else {
    bouton.disabled = !!e; bouton.dataset.etat = e ? "incomplet" : "pret";
    bouton.textContent = `${e && f.groupe ? "À compléter" : f.groupe && aVenir(now) ? "Prévoir" : edition ? (edition.statut === "prevu" ? "Enregistrer comme fait" : "Enregistrer la correction") : "Enregistrer"}${quand ? " · " + quand : ""}`;
  }
  garderBrouillon();
  $("effacer").hidden = !f.groupe || !!edition;
  const pour = $("pour");
  if (pour) pour.textContent = i != null ? `Pour ${f.precision !== "exacte" ? "≈ " : ""}${jourLibelle(i)} ${fmtHeure.format(i)}`
    + (f.groupe && !e && aVenir(now) ? ". Prévu : à confirmer une fois fait, pas compté avant."
      : f.jour == null && jourLibelle(i) === "hier" && (!f.groupe || PREVISIBLES.includes(typeChoisi())) ? ". Pour le prévoir, touchez « Aujourd'hui »." : "") : "";
  const fd = $("fin-duree");
  if (fd) { const d = dureeChoisie(); fd.textContent = d && i != null ? `${fmtHeure.format(i)} → ${fmtHeure.format(i + d * MIN)} · ${d >= 60 ? `${Math.floor(d / 60)} h ${d % 60 ? String(d % 60).padStart(2, "0") : ""}`.trim() : `${d} min`}` : ""; }
  const t = $("pied-total");
  let total = null;
  if (f.groupe === "repas" && f.modeRepas === "detail" && f.aliments.length) {
    const v = totalGlucides(alimentsSaisis());
    total = v != null ? `Total du repas : ${grammes(v)} g de glucides (GDG)` : "Total : indiquez le poids de chaque aliment";
  } else if (f.groupe === "repas" && f.modeRepas === "total" && nombre(f.valeur) != null) total = `Total du repas : ${grammes(nombre(f.valeur))} g de glucides (GDG)`;
  t.textContent = total || ""; t.hidden = !total;
}

/** Garde la saisie en cours sur le téléphone, ou l'efface quand il n'y a plus rien en cours. */
function garderBrouillon() {
  const fiche = ficheOuverte ? { fiche: ficheOuverte.fiche, retour: ficheOuverte.retour, b: ficheOuverte.b } : null;
  if (aGarder(f, edition?.id, fiche)) brouillon.garder({ f, editionId: edition?.id ?? null, fiche }, Date.now());
  else brouillon.effacer();
  const noter = document.querySelector('.onglets button[data-onglet="noter"]');
  if (noter) noter.classList.toggle("a-reprendre", !!(f.groupe || edition) && onglet !== "noter");
}

function enregistrer() {
  const now = Date.now();
  if (erreur(now)) return;
  const debut = instantChoisi(now);
  const type = typeChoisi();
  const duree = type === "activite" ? dureeChoisie() : null;
  const detaille = type === "repas" && f.modeRepas === "detail";
  const produit = type === "resucrage" && f.aliments.length > 0;
  const s = {
    id: edition?.id ?? crypto.randomUUID(), type, instant: debut,
    fin: duree ? debut + duree * MIN : null,
    valeur: type === "activite" || type === "note" ? null : detaille || produit ? totalGlucides(alimentsSaisis()) : nombre(f.valeur),
    aliments: detaille || produit ? alimentsSaisis() : null,
    totalTape: detaille ? nombre(f.valeur) : null,
    motifs: type === "resucrage" ? motifsDe(f) : [],
    statut: aVenir(now) ? "prevu" : "fait", habituel: edition?.habituel ?? null,
    detail: f.detail.trim(),
    intensite: type === "activite" && f.intensite >= 1 ? f.intensite : null,
    profil: type === "activite" ? f.profil : "",
    commentaire: type === "note" ? "" : f.commentaire.trim(),
    precision: f.precision, saisiLe: edition?.saisiLe ?? now, modifieLe: now, supprime: false,
  };
  const enregistree = journal.enregistrer(s);
  const ancien = edition;
  edition = null; f = formVide(); repris = null; brouillon.effacer();
  confirmeJusqua = Date.now() + 3000; setTimeout(majPied, 3100);
  if (ancien) allerA("journal"); else { render(); $("ecran").scrollTop = 0; }
  snackbar(`${s.statut === "prevu" ? "Prévu" : ancien ? (ancien.statut === "prevu" ? "Confirmé" : "Corrigé") : "Enregistré"} · ${resume(s)}`, () => {
    if (ancien) journal.restaurer(ancien); else journal.supprimer(enregistree);
    render();
  });
}

// ------------------------------------------------------------------ onglet Journal : « Journal » et « Mes aliments » (D82)
function vueJournalOnglet() {
  if (ficheOuverte) return vueFiche();
  const segments = el("div", { class: "segments", role: "tablist" },
    ...[["journal", "Journal"], ["aliments", "Mes aliments"]].map(([k, lib]) => el("button", { type: "button", role: "tab",
      "aria-selected": String(sousJournal === k), class: "segment", onclick: () => { sousJournal = k; allerA("journal"); } }, lib)));
  return [segments, ...(sousJournal === "aliments" ? vueMesAliments() : vueJournal())];
}

function vueMesAliments() {
  const liste = trier(fiches.toutes());
  const masquees = fiches.toutes().filter((x) => x.masquee);
  const etoile = (x) => el("button", { type: "button", class: "etoile", "aria-pressed": String(!!x.favori),
    "aria-label": x.favori ? `Retirer ${x.nom} des favoris` : `Mettre ${x.nom} en favori`,
    onclick: () => { fiches.enregistrer(corrigerFiche(x, { favori: !x.favori }, Date.now())); render(); } }, x.favori ? "★" : "☆");
  const r = reglages.lire();
  return [
    el("div", { class: "carte" },
      el("div", { class: "titre-carte" }, "Sauvegarde des aliments"),
      el("p", {}, `${fiches.toutes().filter((x) => !x.masquee).length} aliment(s), ${menus.tous().length} menu(s) habituel(s) sur ce téléphone.`),
      el("p", { class: r.sauvegardeAliments ? "discret" : "ancien" }, r.sauvegardeAliments ? `Dernière sauvegarde : ${fmtQuand.format(r.sauvegardeAliments)}` : "Jamais sauvegardé"),
      el("button", { type: "button", class: "bouton-principal", onclick: sauvegarderAliments }, "Sauvegarder et partager"),
      el("button", { type: "button", class: "bouton-texte", onclick: () => $("fichier-paquet").click() }, "Importer une sauvegarde"),
      el("p", { class: "discret" }, "Le fichier contient les fiches (valeurs, portions, favoris, photos) et les menus, sans aucun repas. "
        + "Gardez-le (Drive, mail…) ; il sert aussi à copier les aliments sur l'autre téléphone.")),
    el("p", { class: "aide" }, "Les fiches de vos aliments. Les 10 premiers favoris ★ sont proposés en tête d'un repas. "
      + "Corriger une fiche ne change pas les repas déjà notés."),
    el("button", { type: "button", class: "bouton-texte", onclick: () => ouvrirFiche(null, { onglet: "journal" }) }, "+ Nouvel aliment"),
    liste.length ? null : el("p", { class: "discret" }, "Aucune fiche pour l'instant : elles se créent en notant un repas détaillé."),
    ...liste.map((x) => el("div", { class: "ligne" }, etoile(x),
      el("div", { class: "corps", role: "button", tabindex: "0", onclick: () => ouvrirFiche(x, { onglet: "journal" }) },
        el("div", {}, x.nom),
        el("div", { class: "sous" }, [`${txt(x.glucides_100g)} g de glucides /100 g`, x.sucres_100g != null ? `dont sucres ${txt(x.sucres_100g)} g` : null,
          x.etat_preparation !== "inconnu" ? ETATS[x.etat_preparation].toLowerCase() : null,
          ...(x.portions || []).map((p) => `${p.nom} ${txt(p.g)} g`), x.resucrage ? (x.repas === false ? "resucrage seulement" : "aliment et resucrage") : null, provenance(x)].filter(Boolean).join(" · "))))),
    section("Menus habituels", ...(menus.tous().length ? menus.tous().map((m) => el("div", { class: "ligne" },
      el("div", { class: "corps" }, el("div", {}, m.nom),
        el("div", { class: "sous" }, m.lignes.map((l) => l.valeur != null
          ? `${l.nom} ${txt(l.valeur)}${l.par === "portions" ? " " + (l.portion?.nom || "") : " g"}${l.par === "glucides" ? " de GDG" : ""}` : l.nom).join(" · "))),
      el("button", { type: "button", class: "bouton-texte", onclick: () => {
        if (confirm(`Supprimer le menu « ${m.nom} » ? Les repas déjà notés ne changent pas.`)) { menus.supprimer(m.id); render(); } } }, "Supprimer")))
      : [el("p", { class: "discret" }, "Aucun menu pour l'instant.")]),
      el("p", { class: "discret" }, "Pour modifier un menu : choisissez-le dans un repas, changez les aliments ou les quantités, puis « Mettre à jour le menu ».")),
    masquees.length ? section(`Masqués (${masquees.length})`, ...masquees.map((x) => el("div", { class: "ligne" },
      el("div", { class: "corps" }, x.nom),
      el("button", { type: "button", class: "bouton-texte", onclick: () => { fiches.enregistrer(corrigerFiche(x, { masquee: false }, Date.now())); render(); } }, "Réafficher")))) : null,
  ];
}

/** Resucrages récents sans motif (36 h) : relancés le matin dans le journal, sans jamais bloquer (D82). */
const sansMotif = () => journal.courantes().filter((s) => s.type === "resucrage" && !motifsDe(s).length && Date.now() - s.instant < 36 * 3600000);

/** Ouvre une saisie en correction ; une autre saisie en cours n'est jamais perdue sans le demander. */
function corrigerSaisie(s) {
  if (edition?.id === s.id) { allerA("noter"); return; }
  if ((f.groupe || edition) && !confirm("Une saisie en cours n'est pas encore enregistrée. L'abandonner pour corriger celle-ci ?")) { allerA("noter"); return; }
  repris = null; edition = s; f = formDe(s); allerA("noter");
}

/** Rappel, dans le Journal, d'une saisie commencée et pas encore enregistrée. */
function bandeauEnCours() {
  if (!f.groupe && !edition) return null;
  const lib = edition ? `Correction de ${fmtHeure.format(edition.instant)} pas encore enregistrée` : `${LIB_GROUPE[f.groupe] || "Saisie"} en cours, pas encore enregistré`;
  return el("div", { class: "en-cours", role: "status" }, el("span", {}, lib),
    el("button", { type: "button", class: "bouton-texte", onclick: () => allerA("noter") }, "Reprendre"));
}

function vueJournal() {
  const r = reglages.lire();
  const saisies = journal.courantes().filter((s) => s.statut !== "prevu");
  const dernier = r.dernierExport ?? null;
  const nouvelles = journal.toutes().filter((s) => dernier == null || s.modifieLe > dernier).length;
  const ancien = dernier == null || Date.now() - dernier > 48 * 3600000;
  const manque = sansMotif();
  const blocs = [
    bandeauEnCours(),
    vuePrevus(),
    el("div", { class: "carte" },
      el("div", { class: "titre-carte" }, `Ce téléphone : ${r.appareil || "?"}`,
        el("button", { type: "button", class: "bouton-texte", onclick: demanderNom }, "Renommer")),
      el("p", {}, `${saisies.length} saisie${saisies.length > 1 ? "s" : ""} · ${nouvelles === 0 ? "tout est exporté" : `${nouvelles} nouvelle${nouvelles > 1 ? "s" : ""} ou corrigée${nouvelles > 1 ? "s" : ""} depuis le dernier export`}`),
      el("p", { class: ancien && nouvelles > 0 ? "ancien" : "discret" }, dernier ? `Dernier export : ${fmtQuand.format(dernier)}` : "Jamais exporté"),
      el("button", { type: "button", class: "bouton-principal", disabled: journal.toutes().length === 0, onclick: exporter }, "Exporter et partager"),
      el("p", { class: "discret" }, "L'export contient tout le journal de ce téléphone, corrections et suppressions comprises. Le refaire ne crée pas de doublon.")),
    manque.length ? el("div", { class: "carte" },
      el("p", {}, `${manque.length} resucrage${manque.length > 1 ? "s" : ""} sans motif. Facultatif : vous pouvez l'ajouter si vous vous en souvenez.`),
      el("button", { type: "button", class: "bouton-texte", onclick: () => corrigerSaisie(manque[0]) },
        `Compléter : ${fmtHeure.format(manque[0].instant)}, ${jourLibelle(manque[0].instant)}`)) : null,
  ];
  if (!saisies.length) blocs.push(el("p", { class: "discret" }, "Aucune saisie pour l'instant."));
  let jour = null;
  for (const s of saisies) {
    const d = local(s.instant, ZONE).date;
    if (d !== jour) { jour = d; blocs.push(el("div", { class: "jour" }, fmtJour.format(s.instant))); }
    const apres = (s.saisiLe - s.instant) / MIN;
    const sous = [motifsDe(s).length ? `motif : ${motifsDe(s).map((m) => LIB_MOTIFS[m].toLowerCase()).join(", ")}` : null, s.commentaire || null,
      s.precision && s.precision !== "exacte" ? PRECISIONS[s.precision].toLowerCase() : null,
      apres > 10 ? `noté après coup, le ${fmtQuand.format(s.saisiLe)}` : null,
      s.confirmeLe ? `prévu à l'avance, confirmé le ${fmtQuand.format(s.confirmeLe)}` : null,
      s.modifieLe > s.saisiLe && s.modifieLe !== s.confirmeLe ? `corrigé le ${fmtQuand.format(s.modifieLe)}` : null].filter(Boolean).join(" · ");
    blocs.push(el("div", { class: "ligne" },
      el("span", { class: "heure" }, (s.precision && s.precision !== "exacte" ? "≈" : "") + fmtHeure.format(s.instant)),
      el("div", { class: "corps", role: "button", tabindex: "0", onclick: () => corrigerSaisie(s) },
        el("div", {}, resume(s)), sous ? el("div", { class: "sous" }, sous) : null),
      el("button", { type: "button", class: "suppr", "aria-label": "Supprimer", onclick: () => supprimer(s) }, "🗑")));
  }
  return blocs;
}

function supprimer(s) {
  if (!confirm(`Supprimer cette saisie ?\n${fmtHeure.format(s.instant)} · ${resume(s)}`)) return;
  journal.supprimer(s);
  render();
  snackbar(`Supprimé · ${resume(s)}`, () => { journal.restaurer(s); render(); });
}

// ------------------------------------------------------------------ sauvegarde des aliments (D91)
async function partagerFichier(fichier, marquer) {
  if (navigator.canShare?.({ files: [fichier] })) {
    try { await navigator.share({ files: [fichier], title: fichier.name }); marquer(); return; } catch (e) {
      if (e.name === "AbortError") return;
    }
  }
  const a = el("a", { href: URL.createObjectURL(fichier), download: fichier.name });
  document.body.append(a); a.click(); a.remove();
  snackbar("Fichier lancé. Est-il bien enregistré ?", marquer, "Oui, enregistré", 30000);
}
async function sauvegarderAliments() {
  const r = reglages.lire(); const now = Date.now();
  const images = [];
  try {
    const connus = new Set(fiches.toutes().map((x) => x.aliment_id));
    for (const p of await photos.liste()) if (connus.has(p.aliment_id)) images.push({ ...p, jpeg: await enTexte(await photos.lire(p.aliment_id, p.sorte)) });
  } catch { if (!confirm("Les photos n'ont pas pu être lues. Sauvegarder les aliments sans leurs photos ?")) return; }
  const json = JSON.stringify(genererPaquet(fiches.toutes(), menus.tous(), r.appareil, now, images), null, 1);
  partagerFichier(new File([json], nomPaquet(r.appareil, now), { type: "application/json" }),
    () => { reglages.modifier({ sauvegardeAliments: now }); render(); });
}
async function importerAliments(fichier) {
  let p;
  try { p = lirePaquet(await fichier.text()); } catch (e) { alert(e.message); return; }
  const now = Date.now();
  const c = comparer(fiches.toutes(), menus.tous(), p, now);
  let prendre = false;
  if (c.differentes.length || c.menusDifferents.length) {
    prendre = confirm([`Sauvegarde de ${p.appareil || "?"} : des valeurs diffèrent de celles de ce téléphone.`,
      ...c.differentes.map(({ locale, fichier: f }) => `• ${locale.nom} : ici ${txt(locale.glucides_100g)} g /100 g, fichier ${txt(f.glucides_100g)} g /100 g`
        + (JSON.stringify(locale.portions || []) !== JSON.stringify(f.portions) ? " (portions différentes)" : "")),
      ...c.menusDifferents.map(({ locale }) => `• menu ${locale.nom}`),
      "", "OK : prendre celles du fichier (l'ancienne version reste dans l'historique).", "Annuler : garder celles de ce téléphone."].join("\n"));
  }
  for (const f of c.nouvelles) fiches.enregistrer(f);
  for (const m of c.menusNouveaux) menus.enregistrer({ ...m, id: m.id || crypto.randomUUID() });
  if (prendre) {
    for (const { locale, fichier: f } of c.differentes) fiches.enregistrer(corrigerFiche(locale, f, now));
    for (const { fichier: m } of c.menusDifferents) menus.enregistrer(m);
  }
  // photos : ajoutées là où il n'y en a pas ; une photo du téléphone n'est jamais remplacée
  let nbPhotos = 0;
  try {
    for (const p of c.photos) if (!(await photos.lire(p.aliment_id, p.sorte))) { await photos.ecrire(p.aliment_id, p.sorte, depuisTexte(p.jpeg)); nbPhotos++; }
  } catch { alert("Les aliments sont importés, mais pas toutes les photos."); }
  render();
  snackbar([`${c.nouvelles.length} aliment(s) ajouté(s)`, nbPhotos ? `${nbPhotos} photo(s)` : null, `${c.identiques} déjà identique(s)`,
    c.differentes.length ? `${c.differentes.length} ${prendre ? "remplacé(s)" : "gardé(s) tels quels"}` : null,
    c.menusNouveaux.length ? `${c.menusNouveaux.length} menu(s) ajouté(s)` : null].filter(Boolean).join(" · "), () => {}, "OK", 8000);
}
$("fichier-paquet").addEventListener("change", (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importerAliments(f); });

async function exporter() {
  const r = reglages.lire();
  const now = Date.now();
  const csv = genererCsv(journal.versions(), r.appareilId, r.appareil, now, ZONE);
  const nom = nomFichier(r.appareil, now, ZONE);
  const fichier = new File([csv], nom, { type: "text/csv" });
  const marquer = () => { reglages.modifier({ dernierExport: now }); render(); };
  if (navigator.canShare?.({ files: [fichier] })) {
    // le partage n'aboutit que lorsqu'une destination a accepté le fichier
    try { await navigator.share({ files: [fichier], title: nom }); marquer(); return; } catch (e) {
      if (e.name === "AbortError") return; // partage annulé : rien n'est marqué comme exporté
    }
  }
  // Téléchargement : le navigateur ne dit pas si le fichier a été gardé. On demande avant de marquer.
  const a = el("a", { href: URL.createObjectURL(fichier), download: nom });
  document.body.append(a); a.click(); a.remove();
  snackbar("Export lancé. Le fichier est-il bien enregistré ?", marquer, "Oui, enregistré", 30000);
}

// ------------------------------------------------------------------ commun
let minuteur = null;
function fermerSnackbar() { $("snackbar").hidden = true; clearTimeout(minuteur); $("snackbar-action").onclick = null; }
function snackbar(texte, action, libelle = "Annuler", duree = 10000) {
  $("snackbar-texte").textContent = texte;
  $("snackbar-action").textContent = libelle;
  $("snackbar").hidden = false;
  $("snackbar-action").onclick = () => { fermerSnackbar(); action(); };
  clearTimeout(minuteur);
  minuteur = setTimeout(fermerSnackbar, duree);
}

function demanderNom() {
  const d = $("dialogue-nom");
  $("champ-nom").value = reglages.lire().appareil || "";
  d.showModal();
}
$("dialogue-nom").addEventListener("cancel", (e) => { if (!reglages.lire().appareil) e.preventDefault(); });
$("dialogue-nom").addEventListener("close", () => {
  const nom = $("champ-nom").value.trim();
  if (nom) reglages.modifier({ appareil: nom });
  if (!reglages.lire().appareil) demanderNom(); else { render(); montrerInfos(); }
});

// Tout changement d'écran ferme le bandeau « Annuler » : il ne doit jamais agir sur une autre saisie que la sienne.
function allerA(o) {
  fermerSnackbar();
  onglet = o; render(); $("ecran").scrollTop = 0;
}
function abandonner(vers) {
  edition = null; f = formVide(); repris = null; brouillon.effacer();
  allerA(vers);
}

function render() {
  const main = $("ecran");
  const garde = onglet === "noter" ? main.scrollTop : 0;
  main.replaceChildren(...(onglet === "noter" ? vueNoter() : vueJournalOnglet()).filter(Boolean));
  main.scrollTop = garde;
  $("pied-noter").hidden = onglet !== "noter" || !!ficheOuverte;
  document.body.classList.toggle("journal", onglet === "journal" || !!ficheOuverte);
  document.querySelectorAll(".onglets button").forEach((b) => {
    if (b.dataset.onglet === onglet) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  $("nom-appareil").textContent = reglages.lire().appareil || "";
  majPied();
}

document.querySelectorAll(".onglets button").forEach((b) => b.addEventListener("click", () => {
  if (b.dataset.onglet === onglet) { if (ficheOuverte) { ficheOuverte = null; render(); } return; }
  ficheOuverte = null; // une fiche non enregistrée est abandonnée
  // Changer d'onglet ne perd rien : la saisie (ou la correction) en cours reste gardée jusqu'à Enregistrer ou Abandonner.
  if (b.dataset.onglet === "journal" && !f.groupe && !edition) f = formVide();
  allerA(b.dataset.onglet);
}));
$("enregistrer").addEventListener("click", enregistrer);
$("effacer").addEventListener("click", effacerSaisie);
$("dialogue-photo").addEventListener("click", () => $("dialogue-photo").close());
// Tant que rien n'est commencé, l'heure proposée suit l'horloge ; dès qu'un type est choisi, elle est figée.
function rafraichirHeure() {
  if (edition || f.groupe || f.heureTouchee) return;
  f.heure = maintenant(Date.now(), ZONE); f.jour = null;
  const c = $("champ-heure"); if (c && document.activeElement !== c) c.value = f.heure;
}

// Thème Nuit : réglage sombre du téléphone, ou de 21:00 à 07:00 (charte, SaisieRapide).
const sombre = matchMedia("(prefers-color-scheme: dark)");
function theme() {
  const h = new Date().getHours();
  const nuit = sombre.matches || h >= 21 || h < 7;
  document.documentElement.setAttribute("data-theme", nuit ? "dark" : "light");
}
sombre.addEventListener("change", theme); theme();

setInterval(() => { theme(); if (onglet === "noter" && !ficheOuverte) { rafraichirHeure(); majPied(); } }, 15000);
addEventListener("pagehide", garderBrouillon);
document.addEventListener("visibilitychange", () => { if (document.hidden) garderBrouillon(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) { theme(); if (onglet === "noter" && !ficheOuverte) { rafraichirHeure(); majPied(); } } });

// installation : sur iPhone, l'app de l'écran d'accueil a son propre stockage, séparé de Safari
// D90 : les deux messages (carnet de recherche, installation) passent dans l'icône ⓘ ; montrés d'office une fois.
const installee = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
$("bouton-infos").addEventListener("click", () => $("dialogue-infos").showModal());
$("dialogue-infos").addEventListener("close", () => reglages.modifier({ infosVues: true }));
const montrerInfos = () => { if (!reglages.lire().infosVues || !installee) $("dialogue-infos").showModal(); };
if (!installee) {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const c = $("conseil-installation");
  c.hidden = false;
  $("bouton-infos").classList.add("signale");
  c.innerHTML = ios
    ? "<b>Avant de noter :</b> touchez Partager <b>⬆︎</b> en bas de Safari, puis « Sur l'écran d'accueil ». Ouvrez ensuite ClariSense depuis l'écran d'accueil : les saisies faites ici dans Safari n'y seraient pas."
    : "<b>Avant de noter :</b> menu <b>⋮</b> de Chrome, puis « Ajouter à l'écran d'accueil » ou « Installer l'application ». Ouvrez ensuite ClariSense depuis l'écran d'accueil.";
}

/** Au lancement : reprend la saisie laissée en cours (app fermée par le téléphone, autre app, appel…). */
function reprendreBrouillon() {
  const b = brouillon.lire();
  if (!b) return;
  const ed = b.editionId ? journal.courantes().find((s) => s.id === b.editionId) : null;
  if (b.editionId && !ed) { brouillon.effacer(); return; } // la saisie corrigée a été supprimée entre-temps
  edition = ed; f = { ...formVide(), ...b.f };
  if (b.f.motif && !b.f.motifs) f.motifs = [b.f.motif]; // brouillon d'avant D92
  if (b.fiche) { ficheOuverte = { ...b.fiche, erreur: "" }; ficheOuverte.b.id ??= b.fiche.fiche?.aliment_id || crypto.randomUUID(); }
  repris = { commenceLe: b.commenceLe };
}

// Premier lancement après la mise à jour : fiches créées à partir des repas et favoris déjà notés.
if (!fiches.initialisee()) fiches.remplacerTout(migrer(journal.toutes(), reglages.lire().favoris || {}, () => crypto.randomUUID(), Date.now()));

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
demanderPersistance();
reprendreBrouillon();
render();
oublierPhotosSansFiche();
chargerCommune();
if (!reglages.lire().appareil) demanderNom();
else montrerInfos();
