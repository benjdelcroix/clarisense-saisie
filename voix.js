// Dictée d'un nombre (D89) : un bouton 🎤 à côté d'une case numérique. Le parent dit le nombre, l'app montre ce qu'elle a
// compris, et rien n'entre dans la case sans « Confirmer ». Aucune action automatique, aucun enregistrement de la voix.
// La reconnaissance est faite par le téléphone : sur place quand il le permet, sinon par son service (Google ou Apple).

const RECO = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null;
export const voixDisponible = () => !!RECO;

const UNITES = { zero: 0, "zéro": 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, "dix-sept": 17, "dix-huit": 18, "dix-neuf": 19,
  vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, "soixante-dix": 70, "quatre-vingt": 80, "quatre-vingts": 80,
  "quatre-vingt-dix": 90, cent: 100, cents: 100 };

/**
 * Nombre lu dans ce qui a été entendu : « 15 », « 12,5 g », « quinze grammes », « vingt-cinq », « deux et demi », « un demi ».
 * Rend null si aucun nombre n'est sûr, ou si plusieurs nombres différents sont entendus (« 15 ou 50 » : on ne choisit pas).
 */
export function lireNombre(texte) {
  const t = String(texte || "").toLowerCase().trim().replace(/\s+/g, " ");
  if (!t) return null;
  const chiffres = [...t.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(",", ".")));
  let n = null;
  if (chiffres.length) {
    if (new Set(chiffres).size > 1) return null;
    n = chiffres[0];
  } else {
    n = enLettres(t);
    if (n == null) return null;
  }
  if (/\bet demi(e)?\b/.test(t) && chiffres.length) n += 0.5;
  return Number.isFinite(n) ? n : null;
}

function enLettres(t0) {
  if (/^(un |une )?demi(e)?\b/.test(t0)) return 0.5;
  const demi = /\bet demi(e)?\b/.test(t0);
  const t = t0.replace(/\bet demi(e)?\b/g, " ");
  const n = entier(t);
  return n == null ? null : demi ? n + 0.5 : n;
}

function entier(t) {
  const mots = t.trim().replace(/ et /g, "-").split(/\s+/).filter((m) => m && !/^(g|gramme|grammes|de|glucides?|gdg|pots?|pâtes?|portions?)$/.test(m));
  let total = null;
  for (const m of mots) {
    const v = valeurMot(m);
    if (v == null) return null;
    total = v === 100 && total ? total * 100 : (total ?? 0) + v;
  }
  return total;
}

function valeurMot(m) {
  if (m in UNITES) return UNITES[m];
  // composés : « vingt-cinq », « soixante-douze », « quatre-vingt-quinze », « trente-et-un »
  const parts = m.split("-").filter((p) => p !== "et");
  if (parts.length < 2) return null;
  for (let k = parts.length - 1; k >= 1; k--) {
    const tete = parts.slice(0, k).join("-"), queue = parts.slice(k).join("-");
    if (tete in UNITES && queue in UNITES && UNITES[tete] >= 20 && UNITES[queue] < 20) return UNITES[tete] + UNITES[queue];
  }
  return null;
}

/** Sur place si le navigateur sait le faire en français (Chrome récent), sinon par le service du téléphone. */
async function surPlace() {
  try {
    if (typeof RECO?.available !== "function") return false;
    return (await RECO.available({ langs: ["fr-FR"], processLocally: true })) === "available";
  } catch { return false; }
}

/** Écoute une phrase. Rend { textes: [alternatives], local } ou lève une erreur lisible. */
export async function ecouter() {
  if (!RECO) throw new Error("La dictée n'est pas disponible sur ce téléphone.");
  const local = await surPlace();
  return new Promise((resolve, reject) => {
    const r = new RECO();
    r.lang = "fr-FR"; r.interimResults = false; r.continuous = false; r.maxAlternatives = 3;
    if (local) { try { r.processLocally = true; } catch { /* ignoré */ } }
    let fini = false;
    r.onresult = (e) => { fini = true; resolve({ textes: [...e.results[0]].map((a) => a.transcript), local }); };
    r.onerror = (e) => {
      fini = true;
      reject(new Error(e.error === "not-allowed" || e.error === "service-not-allowed"
        ? "Micro refusé : autorisez le micro pour ClariSense dans les réglages du téléphone."
        : e.error === "no-speech" ? "Rien entendu. Réessayez en disant seulement le nombre." : "La dictée n'a pas marché. Tapez le nombre."));
    };
    r.onend = () => { if (!fini) reject(new Error("Rien entendu. Réessayez en disant seulement le nombre.")); };
    r.start();
  });
}
