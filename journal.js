// Journal local du téléphone (stockage du navigateur). Une suppression est un marquage, jamais un effacement.
// Le stockage est rendu « persistant » quand le navigateur l'accepte ; l'export reste la sauvegarde de référence.
const CLE = "clarisense.saisies.v1";
const CLE_REGLAGES = "clarisense.reglages.v1";
// Versions remplacées (corrections, suppressions, annulations) : jamais effacées, ajoutées à la suite.
const CLE_HISTORIQUE = "clarisense.historique.v1";

function lireCle(cle) {
  try { return JSON.parse(localStorage.getItem(cle) || "[]"); } catch { return []; }
}
const lire = () => lireCle(CLE);
function ecrire(liste) { localStorage.setItem(CLE, JSON.stringify(liste)); }

export const journal = {
  toutes: () => lire(),
  /** Saisies non supprimées, de la plus récente à la plus ancienne. */
  courantes: () => lire().filter((s) => !s.supprime).sort((a, b) => b.instant - a.instant),
  /** Enregistre une version. Si la saisie existait, l'ancienne version passe dans l'historique ;
   *  la nouvelle reçoit le numéro de révision suivant (1 = première saisie). */
  enregistrer(s) {
    const liste = lire();
    const i = liste.findIndex((x) => x.id === s.id);
    const histo = lireCle(CLE_HISTORIQUE);
    if (i >= 0) {
      histo.push(liste[i]);
      localStorage.setItem(CLE_HISTORIQUE, JSON.stringify(histo));
    }
    const precedentes = histo.filter((x) => x.id === s.id).map((x) => x.revision || 1);
    const v = { ...s, revision: precedentes.length ? Math.max(...precedentes) + 1 : 1 };
    if (i >= 0) liste[i] = v; else liste.push(v);
    ecrire(liste);
    return v;
  },
  /** Versions antérieures d'une saisie, de la plus ancienne à la plus récente. */
  historique: (id) => lireCle(CLE_HISTORIQUE).filter((x) => x.id === id),
  /** Suppression = nouvelle version marquée, qui reprend les valeurs de la précédente. */
  supprimer(s) { return this.enregistrer({ ...s, supprime: true, modifieLe: Date.now() }); },
  /** Annulation (d'une correction ou d'une suppression) = nouvelle version avec les valeurs d'avant, datée de maintenant :
   *  modifie_le ne recule jamais (contrat saisie-app-4). */
  restaurer(s) { return this.enregistrer({ ...s, supprime: false, modifieLe: Date.now() }); },
  /** Toutes les versions de toutes les saisies (historique + versions courantes), pour l'export v4. */
  versions: () => [...lireCle(CLE_HISTORIQUE), ...lire()],
};

export const reglages = {
  lire() {
    let r = {};
    try { r = JSON.parse(localStorage.getItem(CLE_REGLAGES) || "{}"); } catch { r = {}; }
    if (!r.appareilId) { r.appareilId = crypto.randomUUID(); localStorage.setItem(CLE_REGLAGES, JSON.stringify(r)); }
    return r;
  },
  modifier(champs) { localStorage.setItem(CLE_REGLAGES, JSON.stringify({ ...this.lire(), ...champs })); },
};

export async function demanderPersistance() {
  try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}
