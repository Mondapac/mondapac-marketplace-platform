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
| `lock`     | Who may never change it: `data` (labels of values), `safety`, `shared`; `null` = editable                                                                          |
| `slots`    | The `{slots}` its text may use, and the ones it must keep                                                                                                          |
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
  raised. A piece that today's checks refuse stays Missing.
- Parts that nobody can cut from an old text are always Missing after the carry-over, so these mails are English until
  someone translates them: the refund note and "other sellers" of the five `part-*` mails, how to collect and the safety
  line of `order-ready-pickup`, the tracking number and link of `order-shipped`.
- `scripts/ops-data/translations/draft-fa-ar.json` has the new keys, with texts for those parts where the English
  did not change since the draft.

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
- The footer line and "Need help?" of the frame are English in every language, as before.
