# Notifications: the sound of the panels (phase 1, speed mode)

A new notice rings in the seller and the admin panel. Owner decision 2026-12-23: the sound must be
heard by a worker who is not at the computer. This page covers PR 1 (new sounds, reliable
ringing) and PR 2 (the seller panel rings until an order is answered). The settings pages come next.

Code: `packages/ui/src/notifications/` (`sounds.ts` the samples, `chime.ts` the player,
`use-notice-feed.ts` the polling and the rules, `sound-settings.tsx`, `alert-strip.tsx`) and, per
panel, `src/notifications/types.ts` (`RINGS`: which kinds ring, and how).

## What rings

| Panel | Switch (storage id) | Kinds | Default | How |
|---|---|---|---|---|
| Seller | Order sound (`sound`) | New order; an order close to its answer deadline | On | Until the order is accepted or rejected (next section); the deadline has its own sound |
| Admin | Urgent alerts (`urgent`) | A limit was reached or something stopped | On | Up to 3 times, a minute apart, until the notices are opened |
| Admin | Other notifications (`sound`) | Reviews and approvals | Off | Once, at half the volume |

- **Sounds** are made in code, so there is no file to load: three rising notes (default), shop bell,
  phone ring, and one sound each for a deadline and for something that stopped. The two sounds with
  a fixed meaning cannot be chosen.
- **Volume** has three levels, 6 dB apart; the default is the maximum. A page cannot raise the
  volume of the device, so the settings say to check it.
- **Bursts**: notices that arrive between two polls ring once, for the most urgent group.
- **Settings are per browser** (`localStorage`, `mp.<panel>.notices.*`): each switch by its id, plus
  `tone`, `volume`, `heard` (the last notice rung) and `repeat` (rings still to come).

## Ringing until the order is answered (seller)

The ring follows the orders that wait for an answer, not the notices: reading or clearing a notice
does not stop it. Code: `order-ring.ts` (the schedule, a pure function), `use-order-ring.ts` (the
timers and the tabs) and, in the seller panel, `waiting-orders-strip.tsx`.

`GET ordering/seller/orders/waiting` (key `ordering.seller-order.view`, the session's own seller) is
asked with every notice poll. It answers numbers and times only: how many orders wait
(`waiting`), how many of them may ring again and again now (`repeating`), the nearest answer
deadline, when the deadline sound starts, and the server's clock, so a wrong device clock does no
harm. An order whose deadline has passed is no longer counted. The count belongs to `ordering`; the
notifications module reads no order.

The read has no index of its own: it uses the partial index of the seller's open paid orders. On a
local PostgreSQL 16, a seller with 300 waiting, 5,000 accepted and 3,000 shipped orders takes 2.3 ms
(8,000 rows removed by the filter). Its cost grows with all open orders of the seller, so a seller
far above that is the sign to add a smaller partial index of the waiting orders only.

| Moment | Ring |
|---|---|
| First 2 minutes after a new order | Every 10 s: the first at 50 % of the chosen volume, the second at 70 %, then 100 % |
| After that | Every 30 s |
| Close to the deadline (the platform setting `order-acceptance-reminder-minutes`) | The deadline sound, every 15 s |
| Scheduled and Pickup orders outside the seller's business hours (in the seller's own time zone) | Once; the repeats start at opening |
| Automatic acceptance | Nothing waits, so the new-order notice rings 3 times |

- **It stops** when no order waits. In the tab where the seller answers, at once
  (`ordersAnswered()`); on other devices with their next poll, within 30 seconds, or up to a minute
  in a hidden tab. It also stops when the panel has had no answer from the server for 150 seconds;
  the "no connection" strip is up by then.
- **Silence 5 min** (in the strip) is for this browser only. A new order ends it.
- **One tab rings**, as below. The schedule is kept in `mp.seller.notices.orders`, so a page load or
  another tab goes on where the ring was and does not start again.
- **The strip** is on every page while an order waits: the number, the time left and View orders. A
  screen reader hears it once when the number changes, not with each ring or minute. The browser
  tab's title starts with "(1) New order". No customer name, address or price is shown.
- A member without the key sees no strip, makes no request, and hears each new-order notice as in
  automatic acceptance.

The times above are constants (`ORDER_RING`); making them settings is the next PR.

## Reliable ringing

- **Hidden tab**: the panel goes on asking every 30 seconds while a sound is on. A browser slows a
  hidden tab to about one timer a minute, so a ring can be up to a minute late. With all sounds off
  a hidden tab does not ask.
- **Several tabs**: only one rings (Web Locks). If the browser blocks sound in that tab, it asks the
  other tabs to ring (`BroadcastChannel`).
- **Warnings**: a strip under the top bar of every page says when nothing would ring, with the
  button that fixes it: signed out (Sign in, returns to the same page), no connection for two
  minutes (Try again), sound blocked by the browser (Turn on sound). Losing the session or the
  connection also plays one "stopped" sound, once for all tabs.

A notice counts as rung before its sound plays, so two tabs never ring together. If every open tab is
blocked, that ring is lost: the strip, the badge and the screen-reader message still show.

A closed browser, a sleeping computer or a muted device cannot ring. Web Push (phase 2) covers the
closed tab.

## Sessions (security)

- **Admin**: a hidden tab must not keep the 30-minute idle session alive. Its polls carry
  `x-background-poll: 1`; the API then authenticates as usual but does not write `lastSeenAt`. The
  header is believed only on handlers marked `@MayPollInBackground()`, which are the two notice
  reads, and the admin BFF forwards it only for those two GETs. Sending it can only shorten a
  session, never extend it.
- **Seller**: a hidden tab, which polls only while the order sound is on, does refresh the session, up to the absolute lifetime (24 hours, or
  30 days with "keep me signed in"). This is on purpose: a counter computer must go on ringing
  through a quiet day.

## Checks outside CI

`apps/seller/test/panel-sound-shots/` takes screenshots of both panels, the order strip included, and rings a tab that has been
hidden for longer than five minutes in a real Chromium. See its README.

## Later

In the register, `docs/future-enhancements/`:

- Mark an order as prepared or handed over from the counter screen.
- A short PIN to leave the counter screen.
- A separate, limited sign-in for a shop tablet, without a team member.
- SMS or an automatic call for an unanswered order, once an SMS service exists.
- A notice to the admin when an order nears its deadline unanswered.
- A sound uploaded by the seller.
- A separate seller phone app.
