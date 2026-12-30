# Notifications: marketing notifications on a customer's device (marketing plan PR 5.5)

A customer can agree to get offers and news as notifications on a phone or computer. This page covers
the consent, the devices, the sending and the buyer site. Sellers' order notifications are a separate thing with their
own table and rules: [web-push.md](web-push.md). Both use the same server keys and the same accepted
push services.

Code in `apps/api/src/modules/notifications/`: `domain/customer-push.ts`,
`application/customer-push-flow.ts`, the use cases named `*customer-push*` and
`presentation/customer-push.controller.ts`. Table: `notifications.customer_push_devices`.

## Switches

The legal topic `push-marketing` of the Adviser answers page (ADR-0073 decision 4.6): closed until an admin
records the lawyer's answer with a two-step code, and on hold in code until the consent records which limits the
buyer saw (FE-20261226-push-consent-shown-limits). The server also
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

| Route                                        | What it does                                                         |
| -------------------------------------------- | -------------------------------------------------------------------- |
| `GET`                                        | `publicKey` (null: off), `limit`, `granted` and the own `devices`    |
| `POST devices` `{ endpoint, keys, wording }` | The switch was turned on: keeps this browser and records the consent |
| `POST devices/confirm` `{ endpoint, keys }`  | The site was opened: keeps an own device for another 90 days         |
| `DELETE devices/:id`                         | Turns one off, this one or a lost phone                              |
| `DELETE`                                     | Stops everywhere: withdraws the consent and deletes every device     |

Codes: `validation.failed`, `notifications.push-device-limit` (409, ten devices), `notifications.conflict` (409, turned off in
another tab meanwhile), `notifications.push-device-not-found` (404), `notifications.push-unavailable` (503). On a 404 from
`confirm` the browser drops its subscription; on a 503 it keeps it, because the switch may come back.

## When a device leaves

| What happens                                                                    | The device                                                                         |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| The customer turns it off                                                       | Deleted; with the last one the consent is withdrawn                                |
| Another customer signs in on the same browser and opens the site or turns it on | Deleted                                                                            |
| The site was not opened on it for 90 days                                       | Never sent to, deleted by the daily job `notifications.purge-expired-push-devices` |
| The account is erased                                                           | Its data key is destroyed, so the row is unreadable, and deleted within 90 days    |

## Sending

`application/campaign-push-flow.ts` is the only place that sends one, for marketing's campaigns
([campaign-emails.md](../marketing/campaign-emails.md)). For each customer, right before the send:

1. the consent of the channel `push` for the kind (`legal`), asked first and once more just before the
   send;
2. the server key, the Market's switch and the quiet hours of marketing mail;
3. the devices of the last 90 days whose session nobody ended (`identity.customerPushSessions`). A
   device that was signed out, here or from elsewhere, is deleted. A session that only ran out
   counts while identity keeps its record (30 days more), so a customer who never signs in again gets
   nothing after that;
4. one of the customer's **marketing messages in the window** of the rule `marketing-mail`, shared with marketing mail
   ([marketing-mail-limits.md](marketing-mail-limits.md)). All devices together use one. It is given
   back when no device can have got it.

A push service keeps it for a device that is off for at most 12 hours, never into the quiet hours nor
past the end of the campaign, and with urgency `normal`. Payload:
`{ v: 1, kind: 'campaign', title, body, path: '/go/<slug>', language }`. An address the service says is
over (404, 410) is deleted.

| Of its devices                         | Outcome                   |
| -------------------------------------- | ------------------------- |
| One took it                            | `sent`                    |
| None took it, one gave no clear answer | `unknown`, never repeated |
| The service refused our request        | `refused`                 |
| None is left                           | `no-address`              |

The sample goes to the admin as an email, because an admin has no device of the buyer site. The
delivery alert of the sellers' notifications does not count these.

While legal or identity cannot answer, nothing is sent and the campaign waits.

## The buyer site

Code in `apps/web/src/push/`; the worker is `apps/web/public/sw.js`. Account > Settings shows the card
"Notifications on this device" while the Market has them on, or while the buyer still has a device.

- **The words** (john, 25 Dec 2026) are the consent `phone-1`, pinned by
  `apps/web/test/consent-wording.spec.ts`. Persian, for Settings > Languages: «اعلان روی این دستگاه»،
  «پیشنهادها و خبرها»، «پیشنهادها، کوپن‌ها و خبرهای ما را روی همین گوشی یا کامپیوتر بگیرید، حتی وقتی سایت بسته
  است. در هفته حداکثر دو پیام تبلیغاتی می‌فرستیم (ایمیل‌ها هم حساب می‌شوند) و شب‌ها پیامی نمی‌آید. هر وقت
  بخواهید همین‌جا خاموشش کنید.»
- **The numbers in the words** are the rule in force (ADR-0076): `GET notifications/me/push` answers
  `marketing: { perWindow, windowDays, quiet, timeZone }`, and the card says "We send at most 2 marketing messages in
  7 days, emails included, and none from 8 pm to 9 am (Brisbane time)". When it is null the card leaves the sentence out.
  The version stays `phone-1`: the promise is the same, "within the limits shown", and the rule keeps
  every number with its dates. Customer notifications were off in every Market when this changed. Before they go on:
  FE-20261226-push-consent-shown-limits.
- **Turning on** asks the browser's permission in the click, subscribes, then sends the consent. When the
  API refuses, the subscription ends again. The consent goes once, with the session token
  the page held at the press, so it never lands on another customer who signed in here meanwhile.
- **Every visit** of a signed-in buyer confirms a subscribed browser. Without a subscription nothing is
  asked. A 404 ends the subscription, any other refusal keeps it.
- **Signing out** ends the subscription in this browser and closes the notifications still shown.
- **iPhone and iPad** can get them only from the Home Screen (iOS 16.4); the card shows how.
- **The notification** opens its campaign link (`/go/<slug>` of this site, nothing else). "Stop these"
  ends the subscription in the worker, without a sign-in or a page; the next send finds the address
  gone and deletes the device. It stops this device only, and the recorded consent stays until the buyer
  turns the switch off or presses "Turn off on all devices": without a device it sends nothing. Safari and Firefox show no such button: there
  the switch, or the browser's own menu of the notification, does it.
- A new worker waits for the old tabs to close. Switch the Market on some days after the release, so
  that no old worker, which knows no push, gets one.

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
