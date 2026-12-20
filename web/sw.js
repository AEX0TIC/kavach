/* Offline cache for the Kavach app: always tries the network first and falls
 * back to the cached copy, so the app still opens without signal. */
const VERSION = "kavach-v21";
const FILES = [
  "./", "index.html", "app.css", "app.js", "i18n.js", "kavach.js", "upi.js",
  "model.json", "payee_model.json", "decision_model.json", "upi_db.json", "manifest.webmanifest",
  "vendor/jsQR.js", "vendor/qrcode.js",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith("/__lan")) return;
  // Network first, so a new version shows at once; the cache is the offline fallback.
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok && !url.search) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(url.pathname.endsWith("/") ? "./" : e.request, {ignoreSearch: true})));
});
