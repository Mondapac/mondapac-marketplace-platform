// The panel's service worker (`/sw.js`). It only shows a notification for a push and opens the
// orders on a click: no fetch handler and no cache, so it never stands between the panel and its
// server. It fetches nothing and knows no order, customer or amount.

export interface WorkerWords {
  /** `{count}` stands for how many orders wait. */
  readonly 'new-order': Kind;
  readonly 'answer-soon': Kind;
  /** For a message of a newer release. */
  readonly unknown: string;
}
interface Kind {
  readonly title: string;
  readonly none: string;
  readonly one: string;
  readonly many: string;
}

export const ORDERS_PAGE = '/orders';
export const WORKER_ICON = '/icons/icon-192.png';

/** The worker with its words inside: a push arrives with the panel closed, so it can ask for none. */
export function workerScript(words: WorkerWords): string {
  return `'use strict';
const WORDS = ${JSON.stringify(words)};

self.addEventListener('install', () => self.skipWaiting());

function messageOf(data) {
  try {
    const message = data.json();
    if (message.v === 1 && Object.hasOwn(WORDS, message.kind) && message.kind !== 'unknown') {
      return message;
    }
  } catch {}
  return null;
}

self.addEventListener('push', (event) => {
  const message = messageOf(event.data);
  const words = message === null ? WORDS['new-order'] : WORDS[message.kind];
  const count = message === null ? null : Number(message.waiting) || 0;
  const body =
    count === null
      ? WORDS.unknown
      : (count === 0 ? words.none : count === 1 ? words.one : words.many).replace('{count}', count);
  // Always shown: a browser ends the permission of a page whose push stays silent.
  event.waitUntil(
    self.registration.showNotification(words.title, {
      body,
      icon: '${WORKER_ICON}',
      tag: 'orders',
      renotify: true,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((tabs) => {
      // A tab on another page may hold unsaved work: it is left as it is.
      const open = tabs.find((tab) => new URL(tab.url).pathname === '${ORDERS_PAGE}');
      return open ? open.focus() : self.clients.openWindow('${ORDERS_PAGE}');
    }),
  );
});
`;
}
