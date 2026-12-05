// Service worker: makes Chromatophores work offline once it has been opened.
// The cache version and asset list are filled in at build time (vite.config.ts), so every build
// gets a fresh cache and old ones are deleted.
const CACHE = "chromatophores-__VERSION__";
const ASSETS = __ASSETS__;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("chromatophores-") && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    // The page: network first (so updates arrive when online), cache when offline
    event.respondWith(
      fetch(req)
        .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put("./index.html", copy)); return res; })
        .catch(() => caches.match("./index.html", { ignoreSearch: true })),
    );
    return;
  }
  // Everything else (manifest, icons): cache first
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => hit ?? fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })),
  );
});
