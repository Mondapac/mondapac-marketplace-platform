# Notifications: the sound of the panels (speed mode)

A new notice rings in the seller and the admin panel. Owner decision 2026-12-23: the sound must be
heard by a worker who is not at the computer. This page covers the new sounds and reliable
ringing (PR 1), the seller panel ringing until an order is answered (PR 2), the settings pages of
both panels (PR 3) and the Counter screen of the seller panel (PR 6).

Code: `packages/ui/src/notifications/` (`sounds.ts` the samples, `chime.ts` the player,
`use-notice-feed.ts` the polling and the rules, `sound-settings.tsx`, `alert-strip.tsx`) and, per
panel, `src/notifications/types.ts` (which kinds ring, and how).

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
- **A device's own choices** are in its browser (`localStorage`, `mp.<panel>.notices.*`): each switch
  by its id, plus `tone`, `volume`, `heard` (the last notice rung) and `repeat` (rings still to come).
  A choice nobody made follows the shop, then the platform (next section).

## Settings

Three levels, the first that has a say wins: **the platform's limits**, then **the shop**, then
**this device** (`orderAlertsInForce` in `sellers/domain/order-alerts.ts`, `deviceSound` in
`packages/ui`).

| Page | Holds | Stored in |
|---|---|---|
| Admin, Settings > Orders > Order alerts | The default sound, volume and Keep ringing for every shop; for all shops alike: the seconds between rings in the first 2 minutes and after, the minutes of Silence, repeats outside business hours, whether sellers may turn the sound off, whether shops may open the Counter screen, and whether [phone notifications](web-push.md) are on | `settings`, ten definitions `order-alerts-*` |
| Admin, Settings > Team & access > Admin alerts | Which notices are urgent, and how many times an urgent one rings | `settings`, `admin-alerts-urgent` and `admin-alerts-rings` |
| Seller, Settings > Store > Order alerts | The shop's sound, volume and Keep ringing (each may follow the platform), phone notifications for the team, and below them this device's own | `sellers.seller_order_alerts`; the device in its browser |

- **Defaults** are what the panels did before the pages: rising notes, maximum, every 10 s and then
  30 s, 5 minutes of Silence, urgent alerts 3 times.
- **"Sellers can turn the order sound off" off** locks the order sound of every device at on, and,
  where the platform's own Keep ringing is on, that of every shop too, whatever they chose before.
  Silence still works.
- **How a panel learns a change**: the seller panel reads `GET sellers/store-settings/order-alerts`
  when it opens and every 5 minutes with a notice poll, and keeps the answer in
  `mp.seller.notices.defaults`, so a failed read rings as before. The admin panel gets its settings
  with each page the server renders; a page left open follows at its next load. A server that
  cannot read them uses the launch settings: the sound never depends on the read.
- **Who**: the admin pages have `settings.order-alerts.*` and `settings.admin-alerts.*`, `view` and
  `manage`. Any member of an approved shop may read the shop's settings (the panel needs them to
  ring); saving and the history need `sellers.store-settings.edit`. The seller sees what the
  platform set, never who set it.
- **On a phone** the sound settings of the bell open as a sheet of their own, with a way back to the
  notices.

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
| First 2 minutes after a new order | Every 10 s (setting): the first at 50 % of the chosen volume, the second at 70 %, then 100 % |
| After that | Every 30 s (setting) |
| Close to the deadline (the platform setting `order-acceptance-reminder-minutes`) | The deadline sound, every 15 s |
| Scheduled and Pickup orders outside the seller's business hours (in the seller's own time zone) | Once; the repeats start at opening (setting) |
| Keep ringing off, in the shop or on the platform | Once per new order, and once more close to the deadline |
| Automatic acceptance | Nothing waits, so the new-order notice rings 3 times |

- **It stops** when no order waits. In the tab where the seller answers, at once
  (`ordersAnswered()`); on other devices with their next poll, within 30 seconds, or up to a minute
  in a hidden tab. It also stops when the panel has had no answer from the server for 150 seconds;
  the "no connection" strip is up by then.
- **Silence 5 min** (a setting; in the strip) is for this browser only. A new order ends it.
- **One tab rings**, as below. The schedule is kept in `mp.seller.notices.orders`, so a page load or
  another tab goes on where the ring was and does not start again.
- **The strip** is on every page while an order waits: the number, the time left and View orders. A
  screen reader hears it once when the number changes, not with each ring or minute. The browser
  tab's title starts with "(1) New order". No customer name, address or price is shown.
- A member without the key sees no strip, makes no request, and hears each new-order notice as in
  automatic acceptance.

## Counter screen (seller)

`/counter` is a full-screen page for a tablet or monitor that stays on in the shop. It rings with the
same feed and the same order ring as the rest of the panel, keeps the screen awake, and shows the
waiting orders in large type with Accept and Reject. It opens from Orders and from Settings > Store >
Order alerts. Code: `apps/seller/src/counter/`.

- **Start**: a browser plays no sound before a tap, so the page asks for one. The same tap goes to
  full screen where the browser can. Until then the page asks the server for nothing and says that it
  does not ring.
- **What it shows**, because customers can see it: the order number, the delivery method, the time
  left and the products with their quantities. `GET ordering/seller/orders/counter` (key
  `ordering.seller-order.view`, the session's own seller, at most 50 orders, the nearest deadline
  first) does not answer the customer, an address, a note, an amount or a pickup code, so none of
  them reaches the device. `POST ordering/seller/orders/counter/:id/accept` and `/reject` run the use
  cases of the order page, with the same keys and the same two-step rule, and answer only the order
  id and what was done.
- **Roles**: the Order Fulfilment role can accept; rejecting refunds the customer and stays with
  the Seller Owner, so that role sees "To reject an order, ask the Seller Owner".
- **States**: calm (a large 0), orders waiting (the whole screen in the accent colour), and a red
  screen that says it is not ringing: no connection for two minutes, signed out (Sign in returns
  here), no access any more, or closed by the platform. The page keeps its own view of the
  connection, because the panel's strip is silent while a device's sound is off. Sound that is off or
  blocked is a notice at the top with Turn on sound; Start never changes the device's choice.
- **Awake**: the Screen Wake Lock is asked for again when the page comes back to the front and
  every minute after a refusal. If the device refuses or cannot, the page says how to keep the screen on.
- **A tap is safe**: after the cards move, Accept does nothing for 0.7 seconds, so a double tap does
  not accept the next order. An order past its deadline leaves the screen.
- **Automatic acceptance**: nothing waits, so the page only says so and rings for each new order.
- **Off switch**: the admin setting `order-alerts-counter-screen` (on by default) hides the links and
  closes the page, and the read then answers 409 `ordering.counter-screen-off`. A screen that is
  open turns red with its next poll. Answering an order is not blocked by it.
- **A lost tablet**: the guide on the page asks for a separate team member instead of the owner's
  sign-in, which lasts at most 30 days. The Seller Owner can end it from Team > Sign out of all
  devices (`POST identity/seller/team/accounts/:id/sign-out`). That route refuses the owner's own
  account; a tablet signed in as the owner is ended from the account menu > Signed-in
  devices.

Two checks are still open. They cannot run in the test suites:

- **Needed before sellers use the page in production** (Hassan): reject one small order from the Counter
  screen with a real refund, on a test environment with a Stripe test payment.
- See the screen stay on, and hear the ring, on a real tablet.

## Reliable ringing

- **Hidden tab**: the panel goes on asking every 30 seconds while a sound is on. A browser slows a
  hidden tab to about one timer a minute, so a ring can be up to a minute late. With all sounds off
  a hidden tab does not ask.
- **Several tabs**: only one rings (Web Locks). If the browser blocks sound in that tab, it asks the
  other tabs to ring (`BroadcastChannel`).
- **Warnings**: a strip under the top bar of every page says when nothing would ring, with the
  button that fixes it: signed out (Sign in, returns to the same page), no connection for two
  minutes (Try again), notifications no longer allowed for this member (ask an admin), sound
  blocked by the browser (Turn on sound). Losing the session or the
  connection also plays one "stopped" sound, once for all tabs.

A notice counts as rung before its sound plays, so two tabs never ring together. If every open tab is
blocked, that ring is lost: the strip, the badge and the screen-reader message still show.

A closed browser, a sleeping computer or a muted device cannot ring. Web Push (phase 2,
[web-push.md](web-push.md)) covers the closed tab.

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

`apps/seller/test/panel-sound-shots/` takes screenshots of both panels, the order strip and the Counter screen included, and rings a tab that has been
hidden for longer than five minutes in a real Chromium. See its README.

## Later

In the register, `docs/future-enhancements/`:

- Offer Test sound the first time a device opens the panel.
- An open admin page follows a change of Admin alerts without a new page load.
- Show the orders of today on the counter screen where they are accepted automatically.
- Mark an order as prepared or handed over from the counter screen.
- A short PIN to leave the counter screen.
- A separate, limited sign-in for a shop tablet, without a team member.
- SMS or an automatic call for an unanswered order, once an SMS service exists.
- A notice to the admin when an order nears its deadline unanswered.
- A sound uploaded by the seller.
- A separate seller phone app.
