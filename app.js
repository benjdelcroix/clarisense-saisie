// ClariSense Saisie : carnet de recherche pour les deux adultes (Android et iPhone).
// L'app ne calcule rien, ne propose rien et n'alerte pas. Les données restent sur le téléphone jusqu'à l'export.
// Seul calcul affiché : glucides d'un aliment = poids × glucides pour 100 g de sa fiche. Aucune dose, aucun conseil.
import { journal, reglages, demanderPersistance } from "./journal.js";
import { genererCsv, nomFichier, resume, local, PRECISIONS, TYPES, MOTIFS } from "./export.js";
import { glucidesAliment, totalGlucides, lireCommune, grammes } from "./aliments.js";
import { fiches, ETATS, SOURCES, erreurFiche, provenance, nouvelleFiche, corrigerFiche, alimentDuRepas, migrer, trier, chercher,
  homonyme } from "./fiches.js";
import { lireHeure, instantDe, maintenant } from "./heure.js";
import { brouillon, aGarder } from "./brouillon.js";

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const $ = (id) => document.getElementById(id);
const MIN = 60000;

const GROUPES = [["resucrage", "Resucrage"], ["doigt", "Au doigt"], ["insuline", "Insuline"], ["repas", "Repas"],
  ["activite", "Activité"], ["note", "Note"]];
const DUREES = [15, 30, 45, 60, 90];
const LIB_MOTIFS = { hypo_ressentie: "Hypo ressentie", alarme: "Alarme", valeur_basse: "Valeur basse", au_doigt: "Au doigt",
  prevention: "Prévention", autre: "Autre" };
const FAVORIS_MAX = 4;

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
    heureTouchee: false, duree: "", intensite: 0, profil: "", precision: "exacte", motif: "",
    modeRepas: null, aliments: [], recherche: "", choixOuverts: true };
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
    precision: s.precision || "exacte", motif: s.motif || "",
    modeRepas: s.type === "repas" ? (detail ? "detail" : "total") : null,
    // chaque aliment garde la copie de fiche enregistrée avec le repas (valeurs du jour du repas)
    aliments: (s.aliments || []).map(({ quantite_g, ...fiche }) => ({ fiche, quantite: txt(quantite_g) })), choixOuverts: false };
}

function nombre(t) {
  const x = String(t ?? "").trim().replace(",", ".");
  if (x === "") return null;
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
}

/** Aliments du repas tels qu'ils seront enregistrés : copie de la fiche + poids. */
const alimentsSaisis = () => f.aliments.map((a) => alimentDuRepas(a.fiche, nombre(a.quantite)));

const instantChoisi = (now) => instantDe(f.heure, f.jour, now, ZONE);
const fmtHeure = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const fmtJour = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const fmtQuand = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function jourLibelle(ms) {
  const d = local(ms, ZONE).date;
  if (d === local(Date.now(), ZONE).date) return "aujourd'hui";
  if (d === local(Date.now() - 86400000, ZONE).date) return "hier";
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(ms);
}

function erreurRepas(v) {
  if (!f.modeRepas) return "Choisissez : total en grammes ou détail des aliments.";
  if (f.modeRepas === "total") {
    if (v == null) return f.detail.trim() ? null : "Indiquez les glucides ou le repas.";
    return v < 0 || v > 1000 ? "Glucides du repas en grammes." : null;
  }
  if (!f.aliments.length) return "Ajoutez au moins un aliment, ou choisissez « Total en grammes ».";
  for (const a of alimentsSaisis()) if (a.quantite_g == null || a.quantite_g <= 0 || a.quantite_g > 3000) return `${a.nom} : poids en grammes.`;
  if (f.valeur.trim() && (v == null || v < 0 || v > 1000)) return "Total tapé : glucides en grammes.";
  return null;
}

function erreur(now) {
  const v = nombre(f.valeur);
  const e = {
    null: "Choisissez un type.",
    resucrage: (v == null || v <= 0) && !f.detail.trim() ? "Indiquez les grammes pris ou le produit."
      : f.valeur.trim() && (v == null || v <= 0 || v > 200) ? "Glucides pris en grammes." : null,
    doigt: !/^\d+$/.test(f.valeur.trim()) ? "En mg/dL, nombre entier sans virgule (ex. 105)."
      : v < 20 || v > 600 ? "Valeur entre 20 et 600 mg/dL." : null,
    insuline: f.lente == null ? "Choisissez Rapide ou Lente." : v == null || v <= 0 || v > 100 ? "Dose en UI (ex. 2,5)." : null,
    repas: erreurRepas(v),
    activite: !f.detail.trim() ? "Indiquez l'activité."
      : f.duree.trim() && !(/^\d+$/.test(f.duree.trim()) && parseInt(f.duree, 10) > 0) ? "Durée en minutes entières, sans virgule."
        : f.duree && instantChoisi(now) != null && instantChoisi(now) + parseInt(f.duree, 10) * MIN > now + MIN
          ? "La fin serait dans le futur : choisissez le début réel, ou laissez la durée vide." : null,
    note: !f.detail.trim() ? "Écrivez la note." : null,
  }[f.groupe];
  if (e) return e;
  if (instantChoisi(now) == null) return "Heure en heures et minutes, ex. 23:40.";
  if (instantChoisi(now) > now + MIN) return "L'heure choisie est dans le futur.";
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

function recents(type, n) {
  const vus = new Set(); const out = [];
  for (const s of journal.courantes()) {
    if (s.type !== type || (s.valeur == null && !s.detail)) continue;
    const k = `${s.valeur}|${s.detail}`;
    if (!vus.has(k)) { vus.add(k); out.push(s); }
    if (out.length >= n) break;
  }
  return out;
}
function detailsRecents(type, defauts) {
  const l = journal.courantes().filter((s) => s.type === type && s.detail).map((s) => s.detail);
  return [...new Set([...l, ...defauts])].slice(0, 5);
}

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
      el("button", { type: "button", class: "bouton-texte", onclick: () => abandonner("noter") }, "Effacer")) : null,
    section("Quoi ?", puces(GROUPES.map(([k, lib]) => puce(lib, g === k, () => {
      if (g !== k) changer({ ...formVide(), groupe: k, heure: f.heure, jour: f.jour, heureTouchee: f.heureTouchee, precision: f.precision });
    })))),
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
      section("Durée (minutes)", puces(DUREES.map((m) => puce(String(m), f.duree === String(m), () => changer({ duree: String(m) })))),
        champ("duree", "Autre durée, vide si inconnue", { numerique: true, decimal: false })),
      section("Intensité ressentie, de 1 à 10", puces(Array.from({ length: 10 }, (_, i) => i + 1).map((i) =>
        puce(String(i), f.intensite === i, () => changer({ intensite: f.intensite === i ? 0 : i }))))),
      section("Effort", puces(
        puce("Constant", f.profil === "constant", () => changer({ profil: f.profil === "constant" ? "" : "constant" })),
        puce("Intermittent", f.profil === "intermittent", () => changer({ profil: f.profil === "intermittent" ? "" : "intermittent" })))));
  } else if (g === "note") {
    blocs.push(section("Note", champ("detail", "Ce qui s'est passé", { lignes: 3 })));
  }

  blocs.push(sectionHeure(g === "activite" ? "Début" : "Quand ?"));
  if (g && g !== "note") blocs.push(section("Commentaire", champ("commentaire", "Facultatif", { lignes: 2 })));
  return blocs;
}

// Resucrage (D81, D82) : pas de quantités génériques. « Déjà noté » dans une rangée de hauteur fixe, toujours au même
// endroit (même vide), puis les grammes réellement pris. Le motif est facultatif et ne bloque jamais.
function vueResucrage() {
  const r = edition ? [] : recents("resucrage", 4);
  return [
    edition ? null : section("Déjà noté, du plus récent au plus ancien",
      el("div", { class: "rangee-fixe" }, r.length ? r.map((s) => puce([s.valeur != null ? `${txt(s.valeur)} g` : null, s.detail || null].filter(Boolean).join(" · "),
        nombre(f.valeur) === s.valeur && f.detail === (s.detail || ""), () => changer({ valeur: txt(s.valeur), detail: s.detail || "" })))
        : el("span", { class: "discret" }, "Rien encore noté sur ce téléphone."))),
    section("Glucides réellement pris (g)", champ("valeur", "g de glucides", { numerique: true, gros: true })),
    section("Produit", puces(detailsRecents("resucrage", ["Pâte sport", "Jus de fruits", "Sucre"]).map((d) => puce(d, f.detail === d, () => changer({ detail: d })))),
      champ("detail", "Produit (facultatif)")),
    section("Pourquoi ? (facultatif)", puces(MOTIFS.map((m) => puce(LIB_MOTIFS[m], f.motif === m, () => changer({ motif: f.motif === m ? "" : m }))))),
  ];
}

// Champ hh:mm (composant cs-heure de la charte) : on tape l'heure, « Maintenant » la remet à l'heure actuelle.
function sectionHeure(titre) {
  const now = Date.now();
  const hier = local(now - 86400000, ZONE).date;
  const auj = local(now, ZONE).date;
  const autreJour = f.jour != null && f.jour !== hier && f.jour !== auj;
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
      puce("Autre jour…", autreJour, () => changer({ jour: autreJour ? null : local(now - 2 * 86400000, ZONE).date })),
    ),
    autreJour ? el("input", { type: "date", class: "champ", "aria-label": "Jour", max: auj, value: f.jour,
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
  f.aliments.push({ fiche, quantite: "" });
  f.recherche = ""; f.choixOuverts = false;
  render();
  const champs = document.querySelectorAll(".aliment .poids");
  champs[champs.length - 1]?.focus();
}

function vueRepas() {
  const v = nombre(f.valeur);
  const blocs = [section("Comment noter ce repas ?", puces(
    puce("Total en grammes", f.modeRepas === "total", () => changer({ modeRepas: "total" })),
    puce("Détail des aliments", f.modeRepas === "detail", () => changer({ modeRepas: "detail", choixOuverts: !f.aliments.length }))))];
  if (f.modeRepas === "total") {
    blocs.push(section("Glucides du repas", champ("valeur", "g de glucides", { numerique: true, gros: true })));
    // rien ne se perd en silence : le détail déjà commencé est signalé
    const n = f.aliments.length;
    if (n) blocs.push(el("p", { class: "signal" }, (n === 1 ? "1 aliment détaillé ne sera pas enregistré" : `${n} aliments détaillés ne seront pas enregistrés`)
      + " avec ce choix. Revenez au détail pour les garder."));
  } else if (f.modeRepas === "detail") {
    if (v != null) blocs.push(el("p", { class: "aide" }, `Total tapé : ${txt(v)} g. Il est gardé à côté du détail ; le total retenu est la somme des aliments.`));
    blocs.push(section("Aliments", ...f.aliments.map(ligneAliment), choixAliments()));
  }
  blocs.push(section("Repas", champ("detail", "Ex. goûter, pâtes + compote (facultatif)")));
  return blocs;
}

function ligneAliment(a, i) {
  const fiche = a.fiche;
  return el("div", { class: "aliment" },
    el("div", { class: "aliment-haut" },
      el("button", { type: "button", class: "nom-aliment", "aria-label": `Fiche de ${fiche.nom}`,
        onclick: () => ouvrirFiche(fiches.parId(fiche.aliment_id) || fiche, { onglet: "noter", index: i }) }, fiche.nom, el("span", { "aria-hidden": "true" }, " ›")),
      el("label", { class: "poids-label" }, el("input", { type: "text", class: "champ poids", inputmode: "decimal", autocomplete: "off",
        placeholder: "poids", "aria-label": `Poids de ${fiche.nom} en grammes`, value: a.quantite,
        oninput: (e) => { filtreDecimal(e); a.quantite = e.target.value; majPied(); } }), " g"),
      el("button", { type: "button", class: "suppr", "aria-label": `Retirer ${fiche.nom}`, onclick: () => { f.aliments.splice(i, 1); f.choixOuverts = !f.aliments.length || f.choixOuverts; render(); } }, "✕")),
    el("div", { class: "provenance" }, `${txt(fiche.glucides_100g)} g de glucides /100 g · ${provenance(fiche)}`),
    el("div", { class: "discret", id: `alim-g-${i}` }));
}

// Choix d'un aliment : 4 favoris au plus, puis la recherche. Replié dès qu'un aliment est ajouté.
function choixAliments() {
  if (!f.choixOuverts && f.aliments.length) {
    return el("button", { type: "button", class: "bouton-texte", onclick: () => { f.choixOuverts = true; render(); $("recherche")?.focus(); } }, "+ Ajouter un aliment");
  }
  const deja = new Set(f.aliments.map((a) => a.fiche.aliment_id));
  const favs = trier(fiches.toutes()).filter((x) => x.favori && !deja.has(x.aliment_id)).slice(0, FAVORIS_MAX);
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
  if (f.groupe !== "repas") return;
  alimentsSaisis().forEach((a, i) => {
    const n = $(`alim-g-${i}`); if (!n) return;
    const g = glucidesAliment(a);
    n.textContent = g != null ? `= ${grammes(g)} g de glucides` : "";
  });
}

// ------------------------------------------------------------------ fiche aliment (D81) : la seule place où l'on change ses valeurs
function ouvrirFiche(fiche, retour, nom = "") {
  const aujourdHui = local(Date.now(), ZONE).date;
  ficheOuverte = { fiche, retour, erreur: "",
    b: fiche ? { nom: fiche.nom, glucides: txt(fiche.glucides_100g), sucres: txt(fiche.sucres_100g), etat: fiche.etat_preparation,
      source: fiche.source_nutritionnelle, date: fiche.source_date || "", favori: !!fiche.favori }
      : { nom, glucides: "", sucres: "", etat: "inconnu", source: "etiquette", date: aujourdHui, favori: false } };
  render(); $("ecran").scrollTop = 0;
}
function fermerFiche() {
  const retour = ficheOuverte.retour;
  ficheOuverte = null;
  onglet = retour.onglet; render();
}
function brouillonVersChamps(b) {
  return { nom: b.nom.trim(), glucides_100g: nombre(b.glucides), sucres_100g: nombre(b.sucres), etat_preparation: b.etat,
    source_nutritionnelle: b.source, source_date: b.source === "declaration" ? null : b.date || null, favori: b.favori };
}
function enregistrerFiche() {
  const { fiche, b, retour } = ficheOuverte;
  const champs = brouillonVersChamps(b);
  const e = erreurFiche(champs) || (homonyme(fiches.toutes(), champs.nom, fiche?.aliment_id) ? "Un aliment porte déjà ce nom dans « Mes aliments »." : null);
  if (e) { ficheOuverte.erreur = e; render(); return; }
  const now = Date.now();
  const actuelle = fiche ? fiches.parId(fiche.aliment_id) : null;
  const nouvelle = fiches.enregistrer(actuelle ? corrigerFiche(actuelle, champs, now) : nouvelleFiche(champs, crypto.randomUUID(), now));
  if (retour.index != null && f.aliments[retour.index]) f.aliments[retour.index].fiche = nouvelle; // le repas prend la fiche corrigée
  if (retour.ajouter) { f.aliments.push({ fiche: nouvelle, quantite: "" }); f.recherche = ""; f.choixOuverts = false; }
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
    section("Glucides pour 100 g", entree("glucides", "g pour 100 g", true)),
    section("Dont sucres pour 100 g (facultatif)", entree("sucres", "g pour 100 g", true)),
    el("p", { class: "discret" }, "Sur l'étiquette : ligne « Glucides » et ligne « dont sucres », pour 100 g."),
    section("État", puces(Object.entries(ETATS).map(([k, lib]) => puce(lib, b.etat === k, () => changerB({ etat: k }))))),
    section("D'où viennent ces valeurs ?", puces(Object.entries(SOURCES)
      .filter(([k]) => k !== "base_commune" || b.source === "base_commune")
      .map(([k, lib]) => puce(lib, b.source === k, () => changerB({ source: k, date: k === "declaration" ? "" : b.date || local(Date.now(), ZONE).date }))))),
    b.source !== "declaration" ? section("Date de la source", el("input", { type: "date", class: "champ", "aria-label": "Date de la source",
      max: local(Date.now(), ZONE).date, value: b.date, oninput: (e) => { b.date = e.target.value; garderBrouillon(); } })) : null,
    section("Favori", puces(puce("★ Favori", b.favori, () => changerB({ favori: !b.favori })))),
    ficheOuverte.erreur ? el("p", { class: "signal", role: "alert" }, ficheOuverte.erreur) : null,
    el("div", { class: "actions-fiche" },
      el("button", { type: "button", class: "bouton-principal", onclick: enregistrerFiche }, "Enregistrer la fiche"),
      el("button", { type: "button", class: "bouton-texte", onclick: fermerFiche }, "Annuler")),
    fiche && !fiche.masquee && fiches.parId(fiche.aliment_id) ? el("button", { type: "button", class: "bouton-texte",
      onclick: () => { fiches.enregistrer(corrigerFiche(fiches.parId(fiche.aliment_id), { masquee: true }, Date.now())); fermerFiche(); } },
    "Masquer cet aliment (doublon, faute de frappe)") : null,
  ];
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
    bouton.textContent = `${e && f.groupe ? "À compléter" : edition ? "Enregistrer la correction" : "Enregistrer"}${quand ? " · " + quand : ""}`;
  }
  garderBrouillon();
  const pour = $("pour");
  if (pour) pour.textContent = i != null ? `Pour ${f.precision !== "exacte" ? "≈ " : ""}${jourLibelle(i)} ${fmtHeure.format(i)}` : "";
  const t = $("pied-total");
  let total = null;
  if (f.groupe === "repas" && f.modeRepas === "detail" && f.aliments.length) {
    const v = totalGlucides(alimentsSaisis());
    total = v != null ? `Total du repas : ${grammes(v)} g de glucides` : "Total : indiquez le poids de chaque aliment";
  } else if (f.groupe === "repas" && f.modeRepas === "total" && nombre(f.valeur) != null) total = `Total du repas : ${grammes(nombre(f.valeur))} g de glucides`;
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
  const type = { resucrage: "resucrage", doigt: "glycemie_capillaire", insuline: f.lente ? "insuline_lente" : "insuline_rapide",
    repas: "repas", activite: "activite", note: "note" }[f.groupe];
  const duree = parseInt(f.duree, 10);
  const detaille = type === "repas" && f.modeRepas === "detail";
  const s = {
    id: edition?.id ?? crypto.randomUUID(), type, instant: debut,
    fin: type === "activite" && duree > 0 ? debut + duree * MIN : null,
    valeur: type === "activite" || type === "note" ? null : detaille ? totalGlucides(alimentsSaisis()) : nombre(f.valeur),
    aliments: detaille ? alimentsSaisis() : null,
    totalTape: detaille ? nombre(f.valeur) : null,
    motif: type === "resucrage" && f.motif ? f.motif : null,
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
  snackbar(`${ancien ? "Corrigé" : "Enregistré"} · ${resume(s)}`, () => {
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
  return [
    el("p", { class: "aide" }, "Les fiches de vos aliments. Les 4 premiers favoris ★ sont proposés en tête d'un repas. "
      + "Corriger une fiche ne change pas les repas déjà notés."),
    el("button", { type: "button", class: "bouton-texte", onclick: () => ouvrirFiche(null, { onglet: "journal" }) }, "+ Nouvel aliment"),
    liste.length ? null : el("p", { class: "discret" }, "Aucune fiche pour l'instant : elles se créent en notant un repas détaillé."),
    ...liste.map((x) => el("div", { class: "ligne" }, etoile(x),
      el("div", { class: "corps", role: "button", tabindex: "0", onclick: () => ouvrirFiche(x, { onglet: "journal" }) },
        el("div", {}, x.nom),
        el("div", { class: "sous" }, [`${txt(x.glucides_100g)} g de glucides /100 g`, x.sucres_100g != null ? `dont sucres ${txt(x.sucres_100g)} g` : null,
          x.etat_preparation !== "inconnu" ? ETATS[x.etat_preparation].toLowerCase() : null, provenance(x)].filter(Boolean).join(" · "))))),
    masquees.length ? section(`Masqués (${masquees.length})`, ...masquees.map((x) => el("div", { class: "ligne" },
      el("div", { class: "corps" }, x.nom),
      el("button", { type: "button", class: "bouton-texte", onclick: () => { fiches.enregistrer(corrigerFiche(x, { masquee: false }, Date.now())); render(); } }, "Réafficher")))) : null,
  ];
}

/** Resucrages récents sans motif (36 h) : relancés le matin dans le journal, sans jamais bloquer (D82). */
const sansMotif = () => journal.courantes().filter((s) => s.type === "resucrage" && !s.motif && Date.now() - s.instant < 36 * 3600000);

/** Ouvre une saisie en correction ; une autre saisie en cours n'est jamais perdue sans le demander. */
function corrigerSaisie(s) {
  if (edition?.id === s.id) { allerA("noter"); return; }
  if ((f.groupe || edition) && !confirm("Une saisie en cours n'est pas encore enregistrée. L'abandonner pour corriger celle-ci ?")) { allerA("noter"); return; }
  repris = null; edition = s; f = formDe(s); allerA("noter");
}

/** Rappel, dans le Journal, d'une saisie commencée et pas encore enregistrée. */
function bandeauEnCours() {
  if (!f.groupe && !edition) return null;
  const lib = edition ? `Correction de ${fmtHeure.format(edition.instant)} pas encore enregistrée` : `${GROUPES.find(([k]) => k === f.groupe)?.[1] || "Saisie"} en cours, pas encore enregistré`;
  return el("div", { class: "en-cours", role: "status" }, el("span", {}, lib),
    el("button", { type: "button", class: "bouton-texte", onclick: () => allerA("noter") }, "Reprendre"));
}

function vueJournal() {
  const r = reglages.lire();
  const saisies = journal.courantes();
  const dernier = r.dernierExport ?? null;
  const nouvelles = journal.toutes().filter((s) => dernier == null || s.modifieLe > dernier).length;
  const ancien = dernier == null || Date.now() - dernier > 48 * 3600000;
  const manque = sansMotif();
  const blocs = [
    bandeauEnCours(),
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
    const sous = [s.motif ? `motif : ${LIB_MOTIFS[s.motif].toLowerCase()}` : null, s.commentaire || null,
      s.precision && s.precision !== "exacte" ? PRECISIONS[s.precision].toLowerCase() : null,
      apres > 10 ? `noté après coup, le ${fmtQuand.format(s.saisiLe)}` : null,
      s.modifieLe > s.saisiLe ? `corrigé le ${fmtQuand.format(s.modifieLe)}` : null].filter(Boolean).join(" · ");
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
  if (!reglages.lire().appareil) demanderNom(); else render();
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
const installee = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
if (!installee) {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const c = $("conseil-installation");
  c.hidden = false;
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
  if (b.fiche) ficheOuverte = { ...b.fiche, erreur: "" };
  repris = { commenceLe: b.commenceLe };
}

// Premier lancement après la mise à jour : fiches créées à partir des repas et favoris déjà notés.
if (!fiches.initialisee()) fiches.remplacerTout(migrer(journal.toutes(), reglages.lire().favoris || {}, () => crypto.randomUUID(), Date.now()));

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
demanderPersistance();
reprendreBrouillon();
render();
chargerCommune();
if (!reglages.lire().appareil) demanderNom();
