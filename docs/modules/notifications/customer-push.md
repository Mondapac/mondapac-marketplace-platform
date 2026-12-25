# Notifications: marketing notifications on a customer's device (marketing plan PR 5.5)

A customer can agree to get offers and news as notifications on a phone or computer. This page covers
the consent and the devices. Sending and the buyer site's switch come in later PRs of 5.5: until then
nothing is sent and no page offers it. Sellers' order notifications are a separate thing with their
own table and rules: [web-push.md](web-push.md). Both use the same server keys and the same accepted
push services.

Code in `apps/api/src/modules/notifications/`: `domain/customer-push.ts`,
`application/customer-push-flow.ts`, the use cases named `*customer-push*` and
`presentation/customer-push.controller.ts`. Table: `notifications.customer_push_devices`.

## Switches

Market config `notifications.customerPush.enabled`: off for AU, on in the ZZ fixture. The server also
needs its `WEB_PUSH_VAPID_*` keys. While either is missing, `publicKey` is null and no device is added
or confirmed. Turning a device off always works.

## Consent

- It is legal's channel `push`, beside `email`: one never gives or takes back the other. It covers
  the kinds `offers` and `news`, and is recorded with the version of the words shown (`phone-1`).
- **Only the switch gives consent** (`POST devices` with `wording`). A page that merely opens sends
  `POST devices/confirm`, which adds no device and gives no consent.
- One consent for the account, whichever devices it has. Turning off the last device withdraws it.
- The consent can outlive the devices (90 days passed, another customer took over the browser). The
  site then shows the switch as off, and `DELETE /notifications/me/push` withdraws it.
- A device without consent, or a consent without a device, gets nothing: every send must ask legal
  again right before it goes out.

## Routes (`/notifications/me/push`, customer session, CSRF on writes, `no-store`)

| Route | What it does |
|---|---|
| `GET` | `publicKey` (null: off), `limit`, `granted` and the own `devices` |
| `POST devices` `{ endpoint, keys, wording }` | The switch was turned on: keeps this browser and records the consent |
| `POST devices/confirm` `{ endpoint, keys }` | The site was opened: keeps an own device for another 90 days |
| `DELETE devices/:id` | Turns one off, this one or a lost phone |
| `DELETE` | Stops everywhere: withdraws the consent and deletes every device |

Codes: `validation.failed`, `notifications.push-device-limit` (409, ten devices), `notifications.conflict` (409, turned off in
another tab meanwhile), `notifications.push-device-not-found` (404), `notifications.push-unavailable` (503). On a 404 from
`confirm` the browser drops its subscription; on a 503 it keeps it, because the switch may come back.

## When a device leaves

| What happens | The device |
|---|---|
| The customer turns it off | Deleted; with the last one the consent is withdrawn |
| Another customer signs in on the same browser and opens the site or turns it on | Deleted |
| The site was not opened on it for 90 days | Never sent to, deleted by the daily job `notifications.purge-expired-push-devices` |
| The account is erased | Its data key is destroyed, so the row is unreadable, and deleted within 90 days |

## Privacy

The push address is a capability, so it is treated like the sellers': sealed under the customer's data
key, only its SHA-256 is readable, and it is never in an answer or a log.

## Deploy

Migrations `20261225178052` (new empty table) and `20261225178054` (wider CHECKs), then **API and
worker together**: the event `legal.marketing-consent-changed.v1` can now say `channel: push`, which a
worker of the version before does not read. With the switch off nobody can create such an event.
Rolling back `20261225178054` deletes the `push` consents and their history; export them first if any
notification was ever sent, and let the outbox deliver its `push` events before the older version
starts.
