# Notifications: the sound of the panels (phase 1, speed mode)

A new notice rings in the seller and the admin panel. Owner decision 2026-12-23: the sound must be
heard by a worker who is not at the computer. This page covers PR 1 (new sounds, reliable
ringing). Ringing until an order is answered and the settings pages come in the next PRs.

Code: `packages/ui/src/notifications/` (`sounds.ts` the samples, `chime.ts` the player,
`use-notice-feed.ts` the polling and the rules, `sound-settings.tsx`, `alert-strip.tsx`) and, per
panel, `src/notifications/types.ts` (`RINGS`: which kinds ring, and how).

## What rings

| Panel | Switch (storage id) | Kinds | Default | How |
|---|---|---|---|---|
| Seller | Order sound (`sound`) | New order; an order close to its answer deadline | On | The chosen tone; the deadline has its own sound |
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

`apps/seller/test/panel-sound-shots/` takes screenshots of both panels and rings a tab that has been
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
