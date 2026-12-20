// Photos d'une fiche aliment (D85 point 4, D92) : l'emballage et le tableau des valeurs, au plus une de chaque.
// Gardées sur le téléphone (IndexedDB). Chaque photo est redessinée en JPEG : la position GPS et les autres
// informations cachées du fichier d'origine disparaissent. Jamais dans l'export d'analyse, jamais publiées ;
// elles ne sortent que dans la sauvegarde des aliments que le parent partage lui-même.
export const SORTES = { emballage: "Emballage", tableau: "Tableau des glucides" };
const COTE_MAX = 1280; // assez pour relire un tableau nutritionnel
const OCTETS_MAX = 1_000_000;

let base = null;
function ouvrir() {
  base ??= new Promise((ok, ko) => {
    const r = indexedDB.open("clarisense.photos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("photos");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { base = null; ko(r.error); };
  });
  return base;
}
async function faire(mode, action) {
  const db = await ouvrir();
  return new Promise((ok, ko) => {
    const t = db.transaction("photos", mode);
    const r = action(t.objectStore("photos"));
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => ko(t.error);
  });
}
const cleDe = (id, sorte) => `${id}|${sorte}`;

export const photos = {
  lire: (id, sorte) => faire("readonly", (s) => s.get(cleDe(id, sorte))),
  ecrire: (id, sorte, blob) => faire("readwrite", (s) => s.put(blob, cleDe(id, sorte))),
  effacer: (id, sorte) => faire("readwrite", (s) => s.delete(cleDe(id, sorte))),
  /** [{ aliment_id, sorte }] de toutes les photos du téléphone. */
  liste: async () => (await faire("readonly", (s) => s.getAllKeys())).map((k) => {
    const i = k.lastIndexOf("|"); return { aliment_id: k.slice(0, i), sorte: k.slice(i + 1) };
  }),
};

/** Photo prise ou choisie → JPEG réduit, sans les informations du fichier d'origine. */
export async function reduire(fichier) {
  const url = URL.createObjectURL(fichier);
  try {
    const img = new Image();
    await new Promise((ok, ko) => { img.onload = ok; img.onerror = () => ko(new Error("Cette photo ne peut pas être lue. Essayez-en une autre.")); img.src = url; });
    const r = Math.min(1, COTE_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * r)); c.height = Math.max(1, Math.round(img.naturalHeight * r));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.75, 0.6, 0.45]) {
      const b = await new Promise((ok) => c.toBlob(ok, "image/jpeg", q));
      if (b && b.size <= OCTETS_MAX) return b;
    }
    throw new Error("Photo trop lourde, même réduite.");
  } finally { URL.revokeObjectURL(url); }
}

/** Photo ⇄ texte, pour le fichier de sauvegarde. */
export async function enTexte(blob) {
  const o = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < o.length; i += 8192) s += String.fromCharCode(...o.subarray(i, i + 8192));
  return btoa(s);
}
export const depuisTexte = (t) => new Blob([Uint8Array.from(atob(t), (c) => c.charCodeAt(0))], { type: "image/jpeg" });
