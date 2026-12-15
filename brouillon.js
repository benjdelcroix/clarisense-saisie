// Saisie en cours (brouillon) : gardée sur le téléphone jusqu'à « Enregistrer » ou « Abandonner ».
// Le téléphone peut fermer l'app en arrière-plan (autre app, appel, photo) : au retour, la saisie est reprise telle quelle.
// Une seule saisie en cours à la fois. Le brouillon n'est jamais exporté.
const CLE = "clarisense.brouillon.v1";

export const brouillon = {
  /** Garde l'état du formulaire. `editionId` : id de la saisie en correction ; `fiche` : fiche aliment ouverte. */
  garder({ f, editionId = null, fiche = null }, now) {
    const actuel = this.lire();
    const commenceLe = actuel?.commenceLe ?? now;
    localStorage.setItem(CLE, JSON.stringify({ f, editionId, fiche, commenceLe, majLe: now }));
  },
  lire() {
    try {
      const b = JSON.parse(localStorage.getItem(CLE) || "null");
      return b && typeof b === "object" && b.f && typeof b.f === "object" ? b : null;
    } catch { return null; }
  },
  effacer() { localStorage.removeItem(CLE); },
};

/** Un formulaire mérite d'être gardé dès qu'un type est choisi, qu'une correction est ouverte ou qu'une fiche est en cours. */
export const aGarder = (f, editionId, fiche) => !!(f?.groupe || editionId || fiche);
