# Notifications: phone notifications for sellers (Web Push, speed mode)

Panel sound phase 2 (owner decision 2026-12-23): a seller's phone tells of a new order with the panel
closed. This page covers the server (PR 4) and is the contract for the seller panel (PR 5). The sound of
an open panel is in [panel-sound.md](panel-sound.md).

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
tried again. `WEB_PUSH_VAPID_SUBJECT` is sent to the push services: use a shared mailbox of the
platform, never a person's address.

Changing the pair ends every phone's notifications, because a browser is subscribed to one public key.
The panel must then subscribe again (step 3 below).

## API contract for the panel (PR 5)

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

- `publicKey`: the `applicationServerKey`. **Null: phone notifications are off on the platform; hide
  the switch.**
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
| 503 | `notifications.push-unavailable` | Off on the platform |

### `DELETE notifications/seller/push/devices/:deviceId`

Turns one of the member's own devices off, this one or another. Needs no permission. Answers 204, or 404
`notifications.push-device-not-found` (already off, unknown or a colleague's, all alike).

### What the panel has to do

1. Subscribe after a click only: ask permission, then `pushManager.subscribe({ userVisibleOnly: true,
   applicationServerKey: publicKey })`, then `POST`. On an iPhone this works only in a panel added to the
   Home Screen.
2. **Each time the panel opens** with an existing subscription and a signed-in member, `POST` it again.
   This renews the 30 days and ties the device to the current session. Without it, signing out of a
   newer session does not remove the device.
3. If the subscription's `options.applicationServerKey` is not `publicKey`, unsubscribe and subscribe
   again.
4. Turning off here: `DELETE`, then `subscription.unsubscribe()`. At sign-out also call
   `unsubscribe()`; the server removes its side by itself.
5. In the service worker, **always show a notification** for a push (browsers require it), with the
   panel's own words for `kind` and `waiting`, one fixed `tag` and `renotify: true`. Treat an unknown
   `v` or `kind` as a plain "New order". A click opens the orders page.
6. Show the list of the member's devices with Turn off, and say next to the switch that this phone gets
   notifications until sign-out, or for 30 days after the panel was last opened on it (Hassan: a shared
   phone).
7. Show no name, address, product or amount, not even one fetched after the push.
8. Add the three routes to the allow-list in `apps/seller/src/server/bff.ts` (the DELETE with an id
   pattern). It forwards `User-Agent` already, which names the device.

### Left for PR 5 on purpose

- The switches "Phone notifications" of the platform (admin, Order alerts) and of the shop (seller,
  Order alerts), and their check in `SendOrderPush` and `TurnOnPushDevice`. They need a setting
  definition and a column in `sellers.seller_order_alerts`, together with their pages.
- The BFF allow-list, the service worker, the device list and the iPhone guide.

## Later

In the register, `docs/future-enhancements/`:

- Change the VAPID pair without ending every phone's notifications (`web-push-key-rotation`).
- An admin alert when phone notifications fail or our key is refused (`web-push-delivery-alert`).
  **Needed before the feature is turned on in production** (Hassan).

## Tests

No test calls a real push service. `apps/api/test/support/fake-push-service.ts` is a push service on
this machine and a browser with a real key pair, which decrypts what arrives and verifies the VAPID
signature with Node's own crypto, not with the `web-push` library that made them.
