// Offline-first service worker for DSA in Java.
// Bump VERSION on each deploy so clients pick up the new build.
const VERSION = "v6";
const PAGES = `dsa-pages-${VERSION}`;
const STATIC = `dsa-static-${VERSION}`;
const MEDIA = `dsa-media-${VERSION}`;
// Pages need a signed-in session, so they're cached as you visit them (never pre-fetched while signed out).
const CORE = ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(PAGES).then((c) => Promise.allSettled(CORE.map((u) => c.add(u)))).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  const keep = [PAGES, STATIC, MEDIA];
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => !keep.includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// "Download all lessons for offline" from Settings.
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "CACHE_URLS" || !Array.isArray(data.urls)) return;
  const port = event.ports && event.ports[0];
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PAGES);
      let done = 0;
      for (const url of data.urls) {
        try {
          const hit = await cache.match(url);
          if (!hit) {
            const res = await fetch(url, { credentials: "same-origin" });
            if (res.ok && !res.redirected) await cache.put(url, res);
          }
        } catch {
          /* skip failures */
        }
        done++;
        if (port && done % 10 === 0) port.postMessage({ done, total: data.urls.length });
      }
      if (port) port.postMessage({ done, total: data.urls.length, finished: true });
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) return; // never cache code execution

  // Pages: network first. On a slow connection, use the saved copy after 4 s (the network
  // answer still refreshes the saved copy for next time). Offline: saved copy, then the dashboard.
  if (request.mode === "navigate") {
    const network = fetch(request).then((res) => {
      // Only cache real app pages: not redirects (e.g. to /login) and not the auth screens.
      if (res.ok && !res.redirected && res.type === "basic" && !["/login", "/forgot", "/reset", "/signup"].includes(url.pathname)) {
        const copy = res.clone();
        caches.open(PAGES).then((c) => c.put(url.pathname, copy));
      }
      return res;
    });
    const saved = () => caches.match(url.pathname, { ignoreSearch: true });
    event.waitUntil(network.catch(() => {}));
    event.respondWith(
      new Promise((resolve) => {
        let done = false;
        const finish = (res) => {
          if (!done && res) {
            done = true;
            resolve(res);
          }
        };
        const slow = setTimeout(async () => finish(await saved()), 4000);
        network
          .then((res) => {
            clearTimeout(slow);
            finish(res);
          })
          .catch(async () => {
            clearTimeout(slow);
            finish((await saved()) || (await caches.match("/")) || Response.error());
          });
      }),
    );
    return;
  }

  // Next.js build assets, fonts and icons: cache first (they are content-hashed).
  if ((url.origin === self.location.origin && (url.pathname.startsWith("/_next/") || url.pathname.startsWith("/icons/"))) || url.hostname.endsWith("gstatic.com") || url.hostname === "fonts.googleapis.com") {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((res) => {
            if (res.ok || res.type === "opaque") {
              const copy = res.clone();
              caches.open(STATIC).then((c) => c.put(request, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Video thumbnails: stale-while-revalidate.
  if (url.hostname === "i.ytimg.com") {
    event.respondWith(
      caches.open(MEDIA).then(async (c) => {
        const hit = await c.match(request);
        const net = fetch(request)
          .then((res) => {
            if (res.ok || res.type === "opaque") c.put(request, res.clone());
            return res;
          })
          .catch(() => hit);
        return hit || net;
      }),
    );
  }
});

// Tapping a notification: focus an open app window and go to the page, or open one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin);
  if (target.origin !== self.location.origin) return; // only ever open our own pages
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if (new URL(w.url).origin !== self.location.origin) continue;
        await w.focus();
        if ("navigate" in w) {
          try {
            await w.navigate(target.href);
            return;
          } catch {
            /* not controlled by this worker: ask the page instead */
          }
        }
        w.postMessage({ type: "OPEN_URL", url: target.pathname + target.search + target.hash });
        return;
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});

// Reminder pushed from the server: shown even when the app is closed.
self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(d.title || "Time to study DSA", {
      body: d.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: d.tag || "daily",
      renotify: true,
      data: { url: d.url || "/" },
    }),
  );
});
