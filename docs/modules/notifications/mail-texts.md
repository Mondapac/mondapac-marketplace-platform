# Mail registry and typed parts

Email texts plan PR 0.1 (25 December 2026). Every mail the platform sends is in one registry, and the
19 customer mails about orders, cart reminders and review requests are cut into typed parts. No text
of a mail changed. PR 0.2 added the store of edited texts and the port that reads it (ADR-0075). PR 1.2 cut the nine
account and sign-in mails of a customer into parts, and PR 2.1 the 22 account mails of sellers, admins and agents,
again without a changed text. There is no page or
API for the texts yet, so nothing is stored: later PRs of the plan build them.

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
| `optional` | Left out when its value is empty (tracking number); a text: when a slot it must hold is (store credit lock)                                                        |
| `key`      | The whole translation key of a sentence that several mails share (`identity.mail.common.*`); its English is the same in each, else the manifest build fails        |
| `apart`    | A code under a sentence with its own colon: a paragraph of its own                                                                                                 |
| `keep`     | May be reworded but not left out, because a locked part speaks of it                                                                                               |
| `gap`      | `line` or `space`: it stands right under, or in the line of, the part before it in the plain text                                                                  |

`compose-mail.ts` makes three things from the parts: the subject, the plain text and the document of the
layout. What a part looks like comes from its **type**, never from its words, so a translated mail is laid out like
the English one. `LaidOutMailTransport` uses `MailMessage.document` when it is there; `readMailText` stays for
mails without parts and for campaign emails.

`parts/*.ts` may only `import type`: the translation kit reads these files without a build.

A text part of the type `row` is "Label: words" and is shown like a fact: its first colon ends the label. A text without a
colon is a plain paragraph.

**A mail whose states say different things** has its parts in `MailState.texts`, and `texts: null` for the mail as a whole. Ask
`mailTextsOf(mail, state)` and `stateIdsOf(mail)` instead of reading `TYPED_MAILS`, which holds only the mails that always say
the same; `MAILS_WITH_PARTS` lists both kinds. `composeInForce` throws for a state the mail does not have.

**`english-parts/`** has the mails to sellers, admins and agents. They are in English (owner decision), so the manifest
generator does not read that folder and they are not on the translations page.

## Edited texts (ADR-0075)

The default stays in code. An edit is a row of `notifications.mail_texts`; no row means the default.

- **Shape** (`edited-text.ts`): `{ texts, removed, added }`. `texts` has the words of every editable part, also of the ones
  that did not change; `removed` the default paragraphs that are left out; `added` up to three paragraphs
  (`added-1` to `added-3`, each `after` a part of the default). Locked parts are never in it.
- **Checks** (`checkEditedText`): the parts and locks of today's code, the slots, 100 characters for a subject and 600 for
  a part, no line break or hidden character. A removable paragraph is unlocked, has no slot it must keep and is not marked `keep`. No
  paragraph stands between two parts that belong together. Mails with the topic `security`, and those with
  `paragraphs: 'fixed'` in the registry, neither gain nor lose one. It answers every
  problem, so the API uses the same function; content rules (links, code requests, claim words) are added there in 1.1.
- **Reading** (`mail-texts-in-force.ts`): inject `MAIL_TEXTS`, `await mailTexts.inForce(market)` **before** opening a unit of
  work, and pass the answer to `composeInForce` (`compose-in-force.ts`; in `notifications` through `renderMail`). It never
  throws: a failed read, one of more than 2 seconds or a text that does not fit means the whole default mail. The texts
  are remembered 15 seconds per process, so a change is in force within that time.
- **Needs attention** (`mailTextAttention`): `misfit` (the default is sent) or `default-changed` (the edit is sent, but the
  code's words changed since). Worked out at every read, never stored.
- **Log**: `mail.texts.misfit` and `mail.texts.read-failed`, with ids and codes, never a word of a text.
- An edited mail is sent in English in every language until translations follow the edited text (1.3).

Tables: `mail_texts` (in force, draft, `version` for concurrent editors, `revision` of the last publish),
`mail_text_revisions` (append-only by rights and trigger; `published`, `reset`, `all-reset`) and `outbox` (no event yet).
The database refuses a second row for a mail without states too (`NULLS NOT DISTINCT`). `down.sql` refuses while a text exists.

## The account mails of a customer (`parts/account-mails.ts`, 1.2)

`identity` composes them in `CatalogueMailComposer`, which reads `MAIL_TEXTS` only for one that can be edited.

**One sentence may be edited**: "If you forgot your password, you can reset it on the sign-in page." of `existing-account`. The
owner opened only what explains; in these mails every other sentence says what happened or will happen, what to do with the
link or code, how long it works or "if this wasn't you". Subject, heading and button are locked too, also of the two mails with
the topic `account`: anybody can have them sent to somebody else's address. No paragraph is added or left out in any of
the nine. A test pins this. The parts are cut fine enough to open a sentence later by its `lock` alone.

- `EDITABLE_MAIL_IDS` leaves out a mail without an open part, and the composer does not wait for the store to send one.
- Their English is only in the parts. A Market with another default language needs every part key in its `identity`
  catalogue: the API does not start when one is missing, has other slots, or puts a code or a reason in a subject. An edited
  text cannot do that either: the subject of a mail with a code is locked and slots are checked.
- A value that is missing stops the send, as before: such a mail never leaves with `{url}` in it.

## The account mails of sellers, admins and agents (`english-parts/account-mails.ts`, 2.1)

14 mails of sellers, 7 of admins and 1 of agents, with the same rule as the customer's: only a sentence that helps the reader is
open. One each in seven texts, always the part `help`:

| Mail                               | The open sentence                                                             |
| ---------------------------------- | ----------------------------------------------------------------------------- |
| `existing-account.seller`          | How to reset a forgotten password                                             |
| `welcome.seller`, state `approval` | Sign in, tell us about the business and the shop, then submit the application |
| `welcome.seller`, `no-approval`    | Sign in to go to the seller panel                                             |
| `seller-approved.seller`           | Begin with the three steps                                                    |
| `seller-rejected.seller`           | Where to see the status, and whom to ask                                      |
| `seller-suspended.seller`          | Whom to ask                                                                   |
| `reviewer-notice.admin`            | Open the review queue                                                         |

- Locked as `condition`: what we decided, when we review, that a seller can't sell before the approval, that saved steps are kept,
  the three steps and what a new product still needs. Locked as `data`: the reason an admin wrote, which stands in one part and
  whose slot no other part may use, so it never gets into a subject.
- No paragraph is added or left out in any of them.
- The six security mails of admins are view only, have no open part, and are composed without asking the store.
- The parts that customers, sellers and admins share are the same constants of `parts/account-mails.ts`. The six shared lines
  are also in `config/locales/en/identity.json`; a test keeps them equal.
- A Market with another default language sends them in that language, as before: its `identity` catalogue needs a key for every
  part, with the state in it (`identity.mail.welcome.seller.approval.help`), and the API does not start without one.
- The layout no longer reads a reason. One with words such as "requested on" or "if this was not you" turned the paragraph into
  small print or a warning, and a line such as "Verify: https://…" became a button; now it is always plain, one paragraph for
  each line. The plain text is the same.

## Translations

- One key per part: `<mail id>.<part id>` instead of `<mail id>.body`, or the part's own `key`. A mail with states has the
  state in it: `<mail id>.<state id>.<part id>` (`mailKey`). The subject key did not change.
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
- **Account mails (1.2) are not carried over.** Texts that stayed whole kept their key. Eight bodies were cut inside a line,
  where no rule can tell which words of a translation belong to which part, so their 18 new keys start as Missing and the
  mails are English until someone translates them: `existing-account` (`event`, `help`), `reset-password`
  (`instruction`, `sessions`), `password-changed` (`event`, `sessions`), `confirm-email-change` (`event`, `sessions`,
  `expiry`), `email-change-requested` (`event`, `until-then`), `email-changed` (`event`, `sessions`, `old-address`) and
  `limits` and `never-share` of both codes, all with the prefix `identity.mail.` and `.customer.` before the part. The draft file has
  the Persian and Arabic words of each, cut by hand. These mails are sent in the Market's language until 1.4.
- `scripts/ops-data/translations/draft-fa-ar.json` has the new keys. It has no text where the English changed since the
  draft, so eleven mails still need words: the refund note of the eight refund and cancellation mails, two parts of
  `order-ready-pickup`, and both review requests.

## For the next PRs of the plan

- The table key and the read port of edited texts hold a **state id**, null for a mail without states. Parts that differ per state are in `MailState.texts`.
- `body-carry-over.ts` leaves optional parts out of the old English, which is right for `order-shipped` only. A
  mail whose old body had the optional rows in it (`welcome-offer`, 0.3) needs an explicit list instead. The
  fingerprint test shows it.
- A translated marketing mail with an untranslated footer has an English footer (0.3: the footer is one more required text).
- A translated safety line or a web address in a part is not held for a second person yet (1.3).
- `cart-reminder-second` has no heading part: the layout shows the subject. The editor must say so.

- **1.1, the API.** No writer of the tables merges before the content rules are in `checkEditedText`. From the reviews of 0.2:
  - Compare on normalised (NFKC), case-folded text: bare domains, email addresses, phone numbers, requests for a password,
    a sign-in code or the **pickup code**, and sentences that cancel a safety line; labels and the whole mail too.
  - Store and hash the parsed `edit`, never the request body. Bound a part id that comes back in a problem.
  - Refuse view-only mails on every route, bulk ones too. The emergency return empties misfits as well, and locks rows by `id`.
  - A null `state_id` does not work in Prisma's compound key: `findFirst`, then insert, and map the unique violation. Clear a
    JSON column with `Prisma.DbNull`. Cap a draft's size before the database does (64 kB).
  - "Reset to default" stores the default's words as the draft; a publish of them writes `reset`. The emergency return writes
    `meaning-changed`. A test asserts that `revision` has its history row. The note cannot be erased: its field says "no
    personal data". Add the event type to the event catalogue.
- **1.4, the customer's language.** `compose` needs the reader's language (the page's for a visitor); `valuesOf` must format
  dates and durations in it, not in the Market's; `composeTyped` passes the texts of that language and hands on
  `language` of a translated mail, which `ComposedMail` does not have yet, so that `lang` and `dir` are right.
- **1.6, the panel.** Eight of the nine account mails have no editable part: show them, and say why.
- **2.2 and 2.4.** `body-carry-over.ts` and `generate-manifest.mjs` know no states: a customer mail with states needs both. A seller
  mail with states (`sellers.application-receipt`) needs `texts` in its states and its id in `MailWithPartsId`.
- **1.1.** The open sentences of the seller mails tell people to sign in, reset a password or contact support: the content rules
  must refuse a web address, an email address, a phone number and a request for a code or password in them. Refuse as well:
  a request for payment or bank details, words that imitate a locked label ("The reason from Mondapac", which stands beside
  the open sentence of `seller-suspended`), words that contradict a locked sentence ("you can sell now" in `welcome.seller`,
  `approval`), and a text without real words (".").
- **1.6.** Ten seller and agent mails have no editable part: show them, and say why. Name the state of `welcome.seller`. Show an open
  sentence inside its whole paragraph, so that a contradiction with the locked words beside it is seen.
- **1.3.** The relay marks an event as published although nobody listens yet: catch up once from `mail_texts`. Drafts raise
  `version` too, so accept a version greater than the last one, not the next one.
- **2.4.** `checkEditedText` is pure and in `platform`: claim words come to it as data, not by a call to `certification`.

## Add or change a mail

1. Add it to `MAILS` and pass its id as `mail` when it is sent. The type check asks for both.
2. Add a sample to `email-standard.spec.ts` (one per state).
3. A new customer mail gets typed parts: a file entry in `parts/`, composed with `renderMail` (`notifications`), which
   asks for the edited texts in force.
4. Renaming a part, changing its slots or adding an editable part makes an existing edit of that mail misfit: the
   default is sent until an admin has looked. Say so in the release notes.
5. A changed text changes the snapshot of `test/buyer-mail-parts.spec.ts`. Buyer texts need the owner's OK.
6. Do not change a part's English without a look at `body-carry-over.spec.ts`: its fingerprints are those of the old
   bodies, and an environment that has not synced yet needs them. Once every environment runs this release, the
   carry-over can go (FE-20261225-mail-body-carry-over-removal).

## Known limits

- An edited mail is English also in a Market with another default language, while its dates and `lang` stay the Market's.
  Do not turn editing on for such a Market before 1.3 and 1.4.
- The reason of a refund (`{reason}`) is an English phrase inside a translated mail, as before
  (FE-20261206-language-mail-reason-words).
- The label above the heading, the footer line and "Need help?" of the frame are English in every language, as before
  (FE-20261225-mail-frame-translated).
- A tracking button of an outside carrier has no link in the HTML, in every language, as before
  (FE-20261225-mail-tracking-button-dead).
