# Mail registry and typed parts

Email texts plan PR 0.1 (25 December 2026). Every mail the platform sends is in one registry, and the
19 customer mails about orders, cart reminders and review requests are cut into typed parts. No text
of a mail changed. There is no page for the texts yet: later PRs of the plan build it on this registry.

Code: `apps/api/src/platform/mail/texts/`.

## The registry (`mail-registry.ts`)

`MAILS` lists the 91 mails with their id, recipient (`customer`, `seller`, `admin`, `agent`), topic, when they are
sent, family, and their states when one mail says different things (for example the welcome mail
of a seller with and without approval). Six security mails of admins are `access: 'view-only'`.

- `MailMessage.mail` is required and takes only an id of the registry, so **a mail that is not registered does
  not compile**. `apps/api/test/email-standard.spec.ts` checks the other way round: every registered mail
  is composed by its module, with the registered family and states.
- `OUTSIDE_MAILS` are the mails that are sent but are not editable texts of the code (campaign emails, which an
  admin writes, the push sample and the urgent alert). `SHARED_MAIL_TEXTS` are texts inside several mails
  (the marketing footer). Each has a reason.

## Typed parts (`parts/`)

A mail with parts has no body text. Each part has an `id`, a `type`, a name, its English text, and:

| Field      | Meaning                                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lock`     | Why nobody may edit it: `data` (labels of values), `safety`, `shared`, `condition` (a promise or limit); `null` = editable                                         |
| `slots`    | The `{slots}` its text may use, and the ones it must keep. The composer fills no other; a translation that breaks this is not used                                 |
| `value`    | For a value part (fact, items, amount, count, code, button): the slot with the value. The value is always locked, also a button's link; the text is only its label |
| `optional` | Left out when its value is empty (tracking number)                                                                                                                 |
| `gap`      | `line` or `space`: it stands right under, or in the line of, the part before it in the plain text                                                                  |

`compose-mail.ts` makes three things from the parts: the subject, the plain text and the document of the
layout. What a part looks like comes from its **type**, never from its words, so a translated mail is laid out like
the English one. `LaidOutMailTransport` uses `MailMessage.document` when it is there; `readMailText` stays for
mails without parts and for campaign emails.

`parts/*.ts` may only `import type`: the translation kit reads these files without a build.

## Translations

- One key per part: `<mail id>.<part id>` instead of `<mail id>.body`. The subject key did not change.
- A mail is sent in the customer's language only when **every** part has a live text (also an optional part that
  this mail does not show). Otherwise the whole mail is English. Only a translated mail names its `language`, which
  sets `lang` and `dir` of the HTML.
- **One-time carry-over** (`body-carry-over.ts`, `languages/application/key-moves-flow.ts`). The first key sync of
  this release cuts an existing translation of a `.body` key into the new keys, in the same unit that makes the old key
  Obsolete. It does so only when the stored English is exactly the one the code had (fingerprint) and the
  paragraphs and lines match one to one; else the parts are Missing. Status, author, approver and AI mark are kept and never
  raised, and each copied row has an audit row (`languages.translation.carried-over`). A piece that today's checks refuse stays Missing.
- Parts that nobody can cut from an old text are Missing after the carry-over, so seven mails are English until
  someone translates them: the refund note and "other sellers" of the five `part-*` mails, how to collect and the
  safety line of `order-ready-pickup`, the tracking number and link of `order-shipped`. Release step: after the first
  key sync, translate and approve these before a language goes live.
- New keys without a carried translation (prefix `notifications.`): `part-cancelled-by-customer`, `part-expired`,
  `part-not-collected`, `part-not-ready` and `part-rejected` with `.refund-note` and `.other-sellers`;
  `order-ready-pickup.how-to-collect` and `.safety`; `order-shipped.tracking-number` and `.tracking-link`.
- `scripts/ops-data/translations/draft-fa-ar.json` has the new keys. It has no text where the English changed since the
  draft, so eleven mails still need words: the refund note of the eight refund and cancellation mails, two parts of
  `order-ready-pickup`, and both review requests.

## For the next PRs of the plan

- The table key and the read port of edited texts (0.2) hold a **state id** from the start, null for a mail without
  states. The first mail whose parts differ per state (seller welcome, 1.2) gives `MailState` its own `texts`.
- `body-carry-over.ts` leaves optional parts out of the old English, which is right for `order-shipped` only. A
  mail whose old body had the optional rows in it (`welcome-offer`, 0.3) needs an explicit list instead. The
  fingerprint test shows it.
- A translated marketing mail with an untranslated footer has an English footer (0.3: the footer is one more required text).
- Texts under `identity.mail.common.*` are shared by several mails: give a part an optional key of its own (1.2).
- A translated safety line or a web address in a part is not held for a second person yet (1.3).
- `cart-reminder-second` has no heading part: the layout shows the subject. The editor must say so.

## Add or change a mail

1. Add it to `MAILS` and pass its id as `mail` when it is sent. The type check asks for both.
2. Add a sample to `email-standard.spec.ts` (one per state).
3. A new customer mail gets typed parts: a file entry in `parts/`, composed with `renderMail` (`notifications`).
4. A changed text changes the snapshot of `test/buyer-mail-parts.spec.ts`. Buyer texts need the owner's OK.
5. Do not change a part's English without a look at `body-carry-over.spec.ts`: its fingerprints are those of the old
   bodies, and an environment that has not synced yet needs them. Once every environment runs this release, the
   carry-over can go (FE-20261225-mail-body-carry-over-removal).

## Known limits

- The reason of a refund (`{reason}`) is an English phrase inside a translated mail, as before
  (FE-20261206-language-mail-reason-words).
- The label above the heading, the footer line and "Need help?" of the frame are English in every language, as before
  (FE-20261225-mail-frame-translated).
- The tracking button links only to the hosts in `mailLayout.trackingHosts` of the Market. A carrier whose host is not
  there (today Mondapac Drive, whose tracking address is not known yet: FE-20261226-mondapac-drive-tracking-host) has no button in the HTML; the plain text has the link.
