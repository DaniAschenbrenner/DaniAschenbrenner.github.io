/**
 * Keeps the game's pictures, lettering and sounds on the phone, so they are
 * there at once next time.
 *
 * Only those, on purpose. The pages, the code and the styles always come from
 * the site, so nobody can be left on an old version of the game. A kept file
 * is shown straight away and a newer copy fetched behind it for next time.
 * Never touches the database, or anything that isn't ours.
 *
 * To clear every phone's store, change the name below. To stop altogether,
 * replace this file with one that only unregisters itself: deleting it would
 * leave it running on phones that already have it.
 */
const STORE = "napoleon-assets-1";
const HOUR = 3600_000;
const checked = new Map();               // when each was last looked for afresh

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("napoleon-assets-") && k !== STORE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  if (!url.href.startsWith(new URL("assets/", self.registration.scope).href)) return;
  if (!/\.(webp|png|svg|woff2|mp3)$/.test(url.pathname)) return;

  const fresh = async (store) => {
    const res = await fetch(request);
    if (res.status === 200 && res.type === "basic") {
      checked.set(url.href, Date.now());
      await store.put(request, res.clone()).catch(() => {});   // full: carry on without
    }
    return res;
  };
  // Opened and looked in once, and any trouble with the store is the network's job.
  const answer = (async () => {
    const store = await caches.open(STORE).catch(() => null);
    if (!store) return fetch(request);
    const kept = await store.match(request).catch(() => null);
    if (!kept) return fresh(store);
    if (Date.now() - (checked.get(url.href) ?? 0) > HOUR) e.waitUntil(fresh(store).catch(() => {}));
    return kept;
  })();
  e.respondWith(answer);
});
