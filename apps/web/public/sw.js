/* global self, caches */
// The buyer site's service worker (PWA level: installable shell + a real offline page; no offline
// browsing of data). Hand-written, no dependency. Tests load this file in a vm sandbox
// (apps/web/test/service-worker.spec.ts); the rules below are the single source.
//
// CACHING RULES
//   precache   /offline (fetched anonymously, without cookies) + the /_next/static/ files it names
//              + the icons. Install fails if any is missing, so a half-saved offline page is never used.
//   navigation network-first. Only when the network fails is the cached /offline served. No other
//              HTML is ever stored. Page loads of the never-routes below are not handled at all.
//   /_next/static/  same-origin GET, cache-first (files are content-hashed), cache name has the version.
//   everything else is not touched (the browser handles it): non-GET, cross-origin (Stripe...),
//              /api/*, requests with an Authorization header, and the account, cart, checkout and
//              payment routes, page loads included (offline they get the browser's own error).
// PCI DSS 4.0: /_next/static scripts on the checkout page can still come from this worker's cache, so
// sw.js belongs in the payment-page script inventory (6.4.3) and change/tamper detection (11.6.1).
// NOTIFICATIONS (marketing plan PR 5.5, docs/modules/notifications/customer-push.md)
//   A push shows the title and text it carries and opens its page: a campaign link of this site and
//   nothing else. "Stop these" ends this browser's subscription here, without a sign-in or a page; the
//   API finds it gone at the next send. The worker calls no API and keeps nothing of the message.
// UPDATE: no skipWaiting. A new version waits until the old tabs close; the version is the build
// id in this script's URL (?v=), so every deploy installs fresh caches and activate deletes the old ones.

const rawVersion = new URL(self.location.href).searchParams.get('v') || '';
// Constant fallback when the build id is missing; bump it by hand if sw.js changes without a deploy id.
const VERSION = /^[A-Za-z0-9._-]{1,64}$/.test(rawVersion) ? rawVersion : 'v1';
const PREFIX = 'mp-web-';
const SHELL_CACHE = `${PREFIX}shell-${VERSION}`;
const STATIC_CACHE = `${PREFIX}static-${VERSION}`;

const OFFLINE_URL = '/offline';
const PRECACHE_FILES = [
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
  '/icons/apple-touch-icon.png',
];
const NEVER_PREFIXES = ['/api/', '/account', '/cart', '/checkout', '/payment', '/login', '/sell'];

function isNever(pathname) {
  return NEVER_PREFIXES.some(
    (p) => pathname === p.replace(/\/$/, '') || pathname.startsWith(p.endsWith('/') ? p : p + '/'),
  );
}

/** What to do with a request: 'navigate' | 'static' | 'ignore'. */
function decide(request) {
  if (request.method !== 'GET') return 'ignore';
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return 'ignore';
  }
  if (url.origin !== self.location.origin) return 'ignore';
  if (request.headers.has('authorization')) return 'ignore';
  if (isNever(url.pathname)) return 'ignore';
  if (request.mode === 'navigate') return 'navigate';
  if (url.pathname.startsWith('/_next/static/')) return 'static';
  return 'ignore';
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // credentials omit: the saved page is the anonymous one, never a signed-in buyer's.
      const page = await fetch(OFFLINE_URL, { credentials: 'omit', cache: 'reload' });
      // A redirected copy would be refused when answering a navigation, so it is never saved.
      if (!page.ok || page.redirected || page.type !== 'basic') {
        throw new Error('offline page unavailable');
      }
      const html = await page.clone().text();
      const assets = new Set(html.match(/\/_next\/static\/[^"'\s\\)<>]+/g) || []);
      const staticCache = await caches.open(STATIC_CACHE);
      await Promise.all(
        [...assets].map(async (asset) => {
          const response = await fetch(asset, { credentials: 'omit' });
          if (!response.ok) throw new Error('asset unavailable');
          await staticCache.put(asset, response);
        }),
      );
      await Promise.all(
        PRECACHE_FILES.map(async (file) => {
          const response = await fetch(file, { credentials: 'omit' });
          if (!response.ok) throw new Error('icon unavailable');
          await cache.put(file, response);
        }),
      );
      await cache.put(OFFLINE_URL, page);
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, STATIC_CACHE]);
      for (const key of await caches.keys()) {
        if (key.startsWith(PREFIX) && !keep.has(key)) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const action = decide(request);
  if (action === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const saved = await caches.open(SHELL_CACHE).then((c) => c.match(OFFLINE_URL));
        return saved || Response.error();
      }),
    );
  } else if (action === 'static') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        // Only a complete, plain 200 is stored (no opaque, partial or error responses).
        if (response.status === 200 && response.type === 'basic') {
          await cache.put(request, response.clone());
        }
        return response;
      })(),
    );
  }
});

// The words of the button under a notification, approved with the consent (phone-1). A push arrives with
// the site closed, so the worker can ask for no texts; a language not listed here reads English.
const STOP_WORDS = { en: 'Stop these', fa: 'دیگر نفرست', ar: 'أوقِف هذه الإشعارات' };
const RIGHT_TO_LEFT = ['fa', 'ar'];
const CAMPAIGN_PATH = /^\/go\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BRAND = 'Mondapac';

/** What a push says, or null for a message this version cannot read. */
function messageOf(data) {
  try {
    const { v, kind, title, body, path, language } = data.json();
    const known = v === 1 && kind === 'campaign' && CAMPAIGN_PATH.test(path);
    if (!known || typeof title !== 'string' || typeof body !== 'string') return null;
    return { title, body, path, language: Object.hasOwn(STOP_WORDS, language) ? language : 'en' };
  } catch {
    return null;
  }
}

self.addEventListener('push', (event) => {
  const message = messageOf(event.data);
  const language = message ? message.language : 'en';
  // Always shown: a browser ends the permission of a site whose push stays silent.
  event.waitUntil(
    self.registration.showNotification(message ? message.title : BRAND, {
      body: message ? message.body : '',
      icon: '/icons/icon-192.png',
      lang: language,
      dir: RIGHT_TO_LEFT.includes(language) ? 'rtl' : 'ltr',
      data: { path: message ? message.path : '/' },
      actions: [{ action: 'stop', title: STOP_WORDS[language] }],
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  if (event.action === 'stop') {
    // It closes once they really stopped; a browser that could not leaves it there to press again.
    event.waitUntil(
      self.registration.pushManager
        .getSubscription()
        .then((subscription) => subscription === null || subscription.unsubscribe())
        .then((stopped) => stopped && event.notification.close()),
    );
    return;
  }
  event.notification.close();
  const path = event.notification.data && event.notification.data.path;
  event.waitUntil(self.clients.openWindow(CAMPAIGN_PATH.test(path) ? path : '/'));
});
