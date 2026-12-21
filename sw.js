// Hors connexion : l'app (quelques fichiers statiques) est gardée en cache.
// Réseau d'abord (version à jour dès qu'il y a du réseau), cache si le réseau manque ou tarde plus de 3 s.
const VERSION = "saisie-20261221-023231";
const FICHIERS = ["./", "index.html", "style.css", "tokens.css", "app.js", "export.js", "journal.js", "aliments.js", "fiches.js", "heure.js", "brouillon.js", "menus.js", "paquet.js", "habituels.js", "photos.js", "version.js",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const r = await Promise.race([
        fetch(e.request, { cache: "no-cache" }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("lent")), 3000)),
      ]);
      if (r.ok) cache.put(e.request, r.clone());
      return r;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true })) || Response.error();
    }
  })());
});
