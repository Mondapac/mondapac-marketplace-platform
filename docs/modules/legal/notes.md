# legal: build notes (speed mode)

The records the platform keeps for the law. `legal` owns the consent record (ADR-0020 decision
5). The owner approved the personalization plan on 2026-10-18 (decision 3: express opt-in,
one-click unsubscribe, sender identified, Spam Act 2003); under speed mode there is no separate
G1/G2 brief. Package 1b of that plan includes customers package 4 (consent record).

## Package 1b: marketing email consent and one-click unsubscribe

- Tables `legal.marketing_consents` (the current consent per Market, account and channel; one
  row, changed in place) and `legal.marketing_consent_changes` (every change with its source and
  time; insert-only, the proof of consent). Channel `email` only; sources `sign-up`, `account`,
  `unsubscribe-link` (CHECKs). No foreign key to `identity`.
- Express opt-in: no row, or `granted` false, means no marketing. Only a real change is recorded.
- Routes `customers/me/email-preferences` (customer sessions only, CSRF on the write,
  `no-store`): GET, and PUT `{ marketing, source? }` with `source` `sign-up` (the storefront sends
  the unticked sign-up box here right after sign-up, so `identity` stays free of `legal`) or
  `account` (default). Use cases `legal.view-email-preferences` and `legal.set-email-preferences`
  are `own-resources`; no permission key.
- Facade `LEGAL_FACADE`: `marketingEmailConsentOf` (rule `system`) and
  `withdrawMarketingEmailByLink` (rule `anonymous`, withdraw only; notifications calls it after it
  verified the link's signature). Not over HTTP itself.
- notifications: `sendMarketingMail` is the one path for every marketing mail. It asks `legal`
  right before the send, skips a customer without consent, and adds a footer with the sender
  name, the support address and the unsubscribe page link, plus `List-Unsubscribe` and
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058). A Market without
  `notifications.unsubscribePage` and `notifications.oneClickUnsubscribeUrl`, or without a support
  address, sends no marketing mail. Its first sender is package 1c (abandoned cart,
  docs/modules/notifications/cart-reminders.md).
- Route `notifications/unsubscribe/:market?token=` (public, Market from the path because a mail
  client cannot send `x-market-id`): GET checks the link and changes nothing (link scanners), POST
  unsubscribes with any body. The token is `u1.<account id>.<HMAC-SHA-256>` under a key derived
  from the notifications stack secret, bound to the Market, with no expiry (it can only
  withdraw). The query string is never logged.
- No email address, token or consent value reaches a log, an event or an error.

## Before the first real marketing send

- The deployed notifications stack secret (the local stand-in refuses production; K1, Kazem).
- The footer's sender identification: built (footer management phase 4; marketing PR 5.3). The
  company's details are known and stand in `config/markets/AU.json`; no marketing mail leaves until
  they are also filled in at Settings › General › Business details
  (docs/modules/notifications/marketing-mail-limits.md).
- Account deletion (customers package 5) deletes the account's consent rows with the account; the
  history may be kept as the proof of consent for as long as the law asks (decide then).

## Review follow-ups (PR #407: Hassan GO, Mojtaba approved)

- Before package 1c (first sender): the footer's business name, ABN and postal address (Spam Act
  s17; built, see above); the real mail transport carries the two `List-Unsubscribe` headers under DKIM; the
  storefront unsubscribe page keeps the link's token out of the `Referer` of other sites and posts
  same-origin (built in marketing PR 5.1, below).
- `source: sign-up` is what the client says. Later: accept it only shortly after sign-up (or let
  identity record it). The version of the wording is stored since marketing PR 5.1.
- Customers package 5 (account deletion): a migration granting DELETE on `marketing_consents` and a
  retention decision for `marketing_consent_changes` (keep as proof for a set period, or
  pseudonymise). Physical model doc `docs/design/data/legal.md` (Mojtaba).
- Consider a boundary rule so only notifications calls `withdrawMarketingEmailByLink`.

## Consent event (customers management phase 2b, part 4, 16 Nov 2026)

- legal now has an outbox (`legal.outbox`, migration `20261117050700_legal_outbox`, the same
  table, CHECKs, partial index and grants as every module's outbox) and publishes one event,
  `legal.marketing-consent-changed.v1` (aggregate `marketing-consent-change`, the id of the
  history row, version 1): `accountId` and `channel` (`email`) only. Never the value (granted or
  withdrawn), the source or an address; a consumer that needs the value reads
  `CUSTOMER_CONSENT_FACADE` with `legal.customer-consent.view`.
- Written in the unit of the change (sign-up box, account page and the unsubscribe link alike),
  so a change and its event commit together or not at all; a "change" that changes nothing writes
  neither.
- Consumer: customers copies it onto the customer's timeline as `consent-changed`
  (docs/modules/customers/notes.md, Phase 2b, part 4).

## The consent in the buyer's Settings (panel to site links PR 1, 24 Dec 2026)

- Settings › Emails on the buyer site reads and changes the consent through
  `customers/me/email-preferences` (GET, and PUT with `source: account`); the site's relay lets both
  through. The switch is "Offers and news" and names what `sendMarketingMail` sends today: offers,
  cart reminders and review invitations. A failed save puts the switch back and says so; a failed
  read shows no switch.
- The site no longer shows "Recommendations" and "Seller messages": the API holds one marketing
  consent, not a choice per kind. The choice per kind came with marketing PR 5.1 (below).
- "Download my data" is gone from Settings, because nothing was behind it. The page names the
  support address for a copy instead (the contact form shows only once its page is published).
  Later: `FE-20261224-buyer-personal-data-export`.

## Consent per kind of marketing email (marketing PR 5.1, 25 Dec 2026)

- **Kinds.** `offers`, `news`, `cart-reminders`, `review-requests` (`domain/marketing-consent.ts`).
  Every marketing mail is of exactly one kind, `sendMarketingMail` requires it, and the mail goes only
  to a customer who agreed to that kind. A new kind of mail needs a new kind here and a new choice by
  the customer; an older consent never covers it.
- **Record.** `kinds` and `wording` on both consent tables (migration
  `20261225171000_legal_consent_email_kinds`, additive and nullable, so API nodes of the version before
  keep writing). `wording` is the version of the words the customer agreed to: `sign-up-1` (the
  unticked box "Email me offers and news"), `settings-1` (the one switch), `kinds-1` (a switch per
  kind). Changing those words needs a new version; `apps/web/test/consent-wording.spec.ts` pins them.
  `granted` is true while at least one kind is held.
- **Older consents** (`wording` null) cover only what their screen named: the sign-up box offers and
  news, the account page all four. So a customer who only ticked the sign-up box no longer counts for
  cart reminders and review invitations, with the switch on or off. Both mails are in `test` mode, so
  nobody loses a mail.
- **Switch.** Market config `notifications.emailKinds.enabled`, off for AU, on in the ZZ fixture. Off:
  one switch in Settings, `kinds` in the answer is null and a PUT with `kinds` is refused. Choices
  made while it was on are respected after it goes off.
- **PUT `kinds`** names only the kinds that change; the others stay as they are, so a second open tab
  cannot give a consent back. `marketing: false` and the unsubscribe link withdraw all kinds.
- **Unsubscribe page** `/email/unsubscribe?token=` on the buyer site: the page the mail footer has
  always named, missing until now. Opening it changes nothing; the button withdraws, without
  sign-in and without JavaScript. It is `noindex`, left out of analytics page paths, and uses the
  referrer policy `same-origin`: `no-referrer` makes the browser post `Origin: null`, which Next.js
  refuses for a server action. It is not behind the switch, because it can only withdraw.
- The admin customer page and its export show the kinds and the wording. The event is unchanged.
- Tried on 25 Dec 2026 in a browser on the real API (switch on): choose, reload, unsubscribe by link,
  bad link, turn all off.

### Notifications on a phone or computer (marketing PR 5.5)

- A second channel, `push`, with its own record and history. It covers `offers` and `news`, has the
  words `phone-1`, and is given and taken back only through `ownPushConsent` and `setOwnPushConsent`
  of `LegalFacade` (rule `own-resources`), which notifications calls from the switch of a device. A
  CHECK keeps the words of one channel off the other (migration `20261225178054`).
- The admin customer page names it only for a customer who ever chose; `email` is always named.
- Devices, routes and the switch: docs/modules/notifications/customer-push.md.

### Before the first real send (marketing PR 5.3)

- Built: a most of marketing messages and quiet hours, a rule the admin changes (ADR-0076; it starts with two in
  seven days and none from 20:00 to 09:00 in the Market's zone)
  (docs/modules/notifications/marketing-mail-limits.md), and `marketingEmailAudience` (rule `system`),
  which pages the accounts that agree to a kind now, by account id on the unique key of
  `marketing_consents`. Ids only; the send asks for each account's consent again.
- While the switch is off, a customer who only ticked the sign-up box sees the one switch on, and its
  text also names cart reminders and review invitations, which that consent does not cover. Nobody
  gets a mail without consent, but the text says too much: switch the kinds on before the send, or
  make the text exact (Hassan and Reza, review of PR 2341).
- The open points under "Before the first real marketing send" above.
- A sign-up for visitors without an account needs a confirmation mail:
  `FE-20261219-storefront-footer-newsletter`.
- `newMarketingEmailAgreements` (rule `system`, marketing PR 5.4, the automatic welcome email) pages the
  accounts whose first agreement to marketing email falls in a window of 31 days at most and that
  agree to the kind now. One that had agreed before, withdrew and agrees again is not in it. Email
  only, through `marketing_consents_granted_changed_at_idx`; ids only.

The Terms version a buyer accepted and the email about a new one: `buyer-terms.md`.
