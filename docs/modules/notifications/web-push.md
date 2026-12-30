# Notifications: phone notifications for sellers (Web Push, speed mode)

Panel sound phase 2 (owner decision 2026-12-23): a seller's phone tells of a new order with the panel
closed. This page covers the server, the switches and the seller panel. The sound of an open panel is in [panel-sound.md](panel-sound.md).

Code, all in `apps/api/src/modules/notifications/`: `domain/push-device.ts` (accepted addresses, the
limits, the message), `application/push-device-flow.ts` and the use cases named `*push*`,
`infrastructure/web-push-transport.ts`, `presentation/seller-push.controller.ts` and
`presentation/subscribers/push.subscriptions.ts`. Table: `notifications.push_devices`.

## What is sent, and when

| Event | Kind | Sent to |
|---|---|---|
| `ordering.order-paid.v1` | `new-order` | The phones of every seller of the order |
| `ordering.seller-order-acceptance-due-soon.v1` | `answer-soon` | The phones of that seller, once per order |

- **The message** is `{ "v": 1, "kind": "new-order" | "answer-soon", "waiting": 3 }` and nothing else:
  no order, customer, address, product or amount. `waiting` is how many orders of the shop wait for an
  answer. It is 0 for an order accepted at payment.
- **Nothing is sent** when no order waits any more (except one accepted at payment), or for an event
  older than 15 minutes.
- Each device's message is encrypted for that browser (RFC 8291). The push service keeps it for up to
  30 minutes for a phone that is off (`TTL`), delivers it at once (`Urgency: high`), and replaces an
  undelivered older one (`Topic: orders`).
- **Retries**: these are subscriptions of their own, so a push service that is down never delays the
  notice in the panel or the mail. A device not reached (429, 5xx, no answer in 4 s) is tried again
  after 30 s, 1, 2, 4 and 8 minutes; one already reached is skipped. Two events at the same moment may
  at worst repeat a notification.

## Who gets it, and when a device leaves

A device belongs to the member, the seller and the session it was turned on with. **Before every
send** the server asks identity about each device (`orderAlertSessions`). It is sent to only if the
session was not revoked, the account is active and on the team, the seller is approved and the role
holds `ordering.seller-order.view`. Otherwise its row is deleted. If identity cannot answer, nothing is
sent and nothing is deleted.

| What happens | The device |
|---|---|
| Sign-out in the panel (`identity.seller-session-signed-out.v1`, new) | Deleted within seconds |
| Removed from the team, role changed, password or two-step changed, signed out elsewhere, account disabled, shop suspended or rejected | Checked within seconds, deleted if access ended |
| A platform default role changed (names no seller) | Checked at the next order |
| The session only ran out (idle or absolute) | Stays: a phone must ring overnight with the panel closed |
| The push service answers 404 or 410 | Deleted |
| The panel was not opened on it for 30 days | Not sent to, deleted by the daily job `notifications.purge-expired-push-devices` |
| The account is erased | Its key is destroyed, so the row is unreadable, and deleted at the next send |

A shop suspended and later reinstated has to turn its phones on again.

## When phones are not reached: the admin alert

Each send counts its requests by push service (Google, Apple, Mozilla, Microsoft) and quarter of an
hour in `notifications.push_delivery_counts`: taken (`sent`), over (`gone`: 404, 410), `refused` (401,
403 and other 4xx) and `failed` (no answer, 429, 5xx; each retry counts). The count is a unit of its
own after the send: one that cannot be written is logged (`notifications.push-not-counted`) and never
makes a phone ring twice. Kept 30 days. No seller, member or device is in it.

The job `notifications.raise-push-delivery-alert` looks at the last 15 to 30 minutes every 5 minutes
(`domain/push-delivery-health.ts`):

| A service | Counts as |
|---|---|
| Refused more requests than it took | Failing, `refused`: our VAPID key or token. One is enough, since a refusal is not retried |
| Left at least 4 requests without an answer, and more than it took | Failing, `no-answer`. One phone with one order reaches 4 after about 4 minutes |
| Took requests, and neither of the above | Working: its alert closes |
| Got no request for 24 hours | Its alert closes: there is nothing left to say |
| Anything else (few requests, or only phones that are gone) | Unknown: an open alert stays open |

- **The alert** is one admin notice, `admin.push-delivery-failing` (the service and the reason), for
  each time a service starts to fail; `notifications.push_delivery_alerts` holds it open, one per Market
  and service. It is shown to admins with `settings.order-alerts.view`, urgent by default (Admin alerts),
  and opens the service's row on the Order alerts page. A Market that saved its own list of urgent
  alerts before has to switch this one on there.
- **A service that comes and goes** does not fill the bell: one notice in 6 hours for a service and reason. An
  alert that opens sooner shows on the page at once, and is told when the 6 hours are over if it is
  still open (`noticed_at`), so a fault that stays is never silent.
- **The page** Settings > Orders > Order alerts shows the last 24 hours by service
  (`GET notifications/admin/push-delivery`, same key), and says so when the server has no VAPID key.
- **What it does not see**: a fault of our own before the request (identity, the switches, a data key
  that cannot be read) or a worker that is down. Those are failed event deliveries and log lines.
- **Every other 4xx is `refused` too** (400, 413), on purpose: a request no service takes reaches no
  phone, whatever the code. The alert then says "our key" although the fault is in the request; the
  status in the log line `notifications.push-not-taken` tells them apart.
- **A phone can cause a false alert**: a device subscribed with another key is refused, and with no other
  phone of that service in the same half hour it looks like our key. The text of the notice is the same;
  the counts on the page show it is one phone.

## Security

- **Addresses (SSRF)**: a push address is client input that the server later calls. Only `https` on
  the default port, with no user or fragment, on `fcm.googleapis.com`, `*.push.services.mozilla.com`,
  `*.push.apple.com` or `*.notify.windows.com` is accepted. This is checked at registration and again
  before each request. Redirects are never followed and the answer's body is not read.
- **Storage**: the address and the browser's two keys are sealed under the member's own data key
  (`SubjectKeyService`); only a SHA-256 of the address is readable. They are in no answer, log, event or
  error. Logs have the service's host, a status, ids and counts.
- **Limit**: 10 devices per member and Market. The eleventh is refused, none is dropped silently; the
  count and the write are one serializable unit.
- **One send reads at most 500 devices**, those confirmed last, over all sellers of the order. That is 50
  members with 10 devices each. Above it the rest get nothing and the log has
  `notifications.push-devices-capped`: the sign to send in pages.
- **No proof of ownership**: whoever holds a browser's address can register it, and it then moves to
  their account. The address is an unguessable secret of that browser, and the server never gives it
  out, so this is accepted. The two browser keys are checked for form only.
- **No foreign key** from `push_devices` to the account, the seller or the session: those tables belong
  to `identity`, and modules do not reference each other's tables. The events, the check before each
  send and the 30-day job delete the rows instead.
- **Acting as a seller**: such a session can neither see, add nor remove a device.
- **The VAPID private key** is a server secret (`.env.example`, `WEB_PUSH_VAPID_*`). It is never echoed;
  a pair whose halves do not match stops the start. Each environment has its own pair.

## Configuration

`WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY` and `WEB_PUSH_VAPID_SUBJECT`, all three or
none, for the `api` and the `worker` role alike. Unset, phone notifications are off: `publicKey` is null
and nothing is sent. The worker needs outbound HTTPS to the four services. An error line
`notifications.push-refused` means a push service does not accept our key or token; such a send is not
tried again, and the admins are [alerted](#when-phones-are-not-reached-the-admin-alert). `WEB_PUSH_VAPID_SUBJECT` is sent to the push services: use a shared mailbox of the
platform, never a person's address.

Changing the pair ends every phone's notifications, because a browser is subscribed to one public key.
The panel subscribes again when it is next opened.

## API contract for the panel

Seller session, `Cache-Control: no-store`; the two writes need the CSRF header and the panel's origin.
Errors are `{ statusCode, code, details? }`.

### `GET notifications/seller/push`

Needs `ordering.seller-order.view`.

```json
{
  "publicKey": "B…",
  "limit": 10,
  "devices": [
    {
      "id": "0199…",
      "device": "chrome.android",
      "createdAt": "2026-12-23T10:00:00Z",
      "renewedAt": "2026-12-23T10:00:00Z",
      "lastSentAt": null,
      "current": true
    }
  ]
}
```

- `publicKey`: the `applicationServerKey`. **Null: they cannot be turned on
  now** (off on the platform or in the shop, or no VAPID key); the devices are listed all the same.
- `devices`: the member's own, newest first. `device` is `<browser>.<system>`, as in Signed-in devices,
  or null. `current` is true for a device turned on or last confirmed with this session.

### `POST notifications/seller/push/devices`

Needs `ordering.seller-order.view`. Turns this browser on, or confirms it. The body has these two keys
only; leave out the `expirationTime` of `PushSubscription.toJSON()`:

```json
{ "endpoint": "https://fcm.googleapis.com/…", "keys": { "p256dh": "…", "auth": "…" } }
```

Answers 200 with one device, as above.

| Status | Code | Meaning for the panel |
|---|---|---|
| 400 | `validation.failed`, field `endpoint`, `push-service-unknown` | This browser's push service is not supported |
| 400 | `validation.failed`, field `keys.p256dh` or `keys.auth`, `invalid` | A malformed subscription |
| 403 | `access.denied` | The member may not see orders |
| 409 | `notifications.push-device-limit` | 10 devices already; show the list to turn one off |
| 503 | `notifications.push-unavailable` | Off on the platform or in the shop |

### `DELETE notifications/seller/push/devices/:deviceId`

Turns one of the member's own devices off, this one or another. Needs no permission. Answers 204, or 404
`notifications.push-device-not-found` (already off, unknown or a colleague's, all alike).

## The switches

Three levels, and a phone gets a notification only when all three are on:

| Who | Where | Kept in | At launch |
|---|---|---|---|
| Mondapac | Admin, Settings > Orders > Order alerts, "Phone notifications" | `settings`, `order-alerts-phone-notifications` | **Off** |
| The shop | Seller, Settings > Store > Order alerts, "Phone notifications for the team" | `sellers.seller_order_alerts.phone_notifications` | On |
| The member | The same page, "Notifications on this device" | `notifications.push_devices` | Off |

- While the platform's switch is off, the seller panel shows nothing of phone notifications.
- `SendOrderPush` asks for the first two before each send. Off: nothing is sent and the devices stay, so
  turning the switch on again needs nothing from the members. Not readable: the send is tried again.
- `TurnOnPushDevice` answers 503 and `ListOwnPushDevices` gives `publicKey: null` while either is off or
  not readable.
- **Do not turn the platform's switch on in production** before the trial marked under Later.

## The seller panel

Code in `apps/seller/src/push/`; the service worker is the route `app/sw.js`, the manifest
the route `app/manifest.webmanifest`.

- **Turning on** happens on a click only: permission, service worker, `pushManager.subscribe`, `POST`. A
  refusal of the API ends the browser's subscription again. The browser remembers only the device's id
  (`mp.seller.push.device`).
- **Each time the panel opens** with a subscription, the browser confirms itself with the same `POST`:
  this renews the 30 days and ties the device to the session. If its device is no longer in the member's
  list (turned off elsewhere, expired, or another member signed in on a shared phone), it unsubscribes
  and is never turned on again by itself. After a change of the VAPID key it subscribes again.
- **Turning off** is a `DELETE` and `unsubscribe()`. Signing out also unsubscribes, waiting 2 s at most;
  the server removes its side by itself.
- **The service worker** always shows a notification for a push (browsers require it), with one `tag`, so
  a new one replaces the last and sounds again. Its words are inside the script, from `push.worker` of
  the panel's texts in the member's language. The panel asks for the script again when it opens and after a change of
  language. The browser also asks by itself, at times with nobody signed in: `/sw.js` is then an error (503), as it
  is when the texts cannot be read, and the phone keeps the script and the words it has. An unknown `v` or `kind` reads as a plain "New order". It has no `fetch` handler and
  no cache, and asks the server for nothing. A click opens `/orders`, or the tab already there; a tab on
  another page may hold unsaved work and is left alone.
- **iPhone and iPad** can do this only in a panel added to the Home Screen (iOS 16.4). In the browser the
  page shows the steps instead of the switch. The panel on the Home Screen has a sign-in of its own.
- **The CSP** has `worker-src 'self'`: without it `script-src` applies to workers.

## Before turning it on in production

1. The trial on real phones (`web-push-phone-trial`) is done.
2. The environment has its own VAPID pair, for the `api` and the `worker` role.
3. Someone is named to open Settings > Orders > Order alerts **every day** and look at the delivery
   rows, until the alert is also mailed (`web-push-delivery-alert-mail`). Hassan's condition: the bell
   alone is seen only by an admin who has the panel open.

## Later

In the register, `docs/future-enhancements/`:

- Change the VAPID pair without ending every phone's notifications (`web-push-key-rotation`).
- A mail to the admins as well, for when nobody has the panel open (`web-push-delivery-alert-mail`).
- A trial on a real iPhone and a real Android phone, locked and with the panel closed
  (`web-push-phone-trial`). **Needed before the feature is turned on in production.** The run on 23 Dec
  2026 used Chromium with a made-up subscription and a simulated push.

## Tests

No test calls a real push service. `apps/api/test/support/fake-push-service.ts` is a push service on
this machine and a browser with a real key pair, which decrypts what arrives and verifies the VAPID
signature with Node's own crypto, not with the `web-push` library that made them.
