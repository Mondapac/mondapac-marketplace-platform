# Mail registry and typed parts

Email texts plan PR 0.1 (25 December 2026). Every mail the platform sends is in one registry, and the
19 customer mails about orders, cart reminders and review requests are cut into typed parts. No text
of a mail changed. PR 0.2 added the store of edited texts and the port that reads it (ADR-0075). PR 1.1 added the API to edit
them, PR 1.5 the preview and the test. The page comes with 1.6 to 1.8, and publishing is off until then (`mailTexts.editing`).

Code: `apps/api/src/platform/mail/texts/`.

## The registry (`mail-registry.ts`)

`MAILS` lists the 92 mails with their id, recipient (`customer`, `seller`, `admin`, `agent`), topic, when they are
sent, family, and their states when one mail says different things (for example the welcome mail
of a seller with and without approval). Six security mails of admins and the mail that
  says that an email's text changed are `access: 'view-only'`.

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
| `keep`     | May be reworded but not left out, because a locked part speaks of it                                                                                               |
| `gap`      | `line` or `space`: it stands right under, or in the line of, the part before it in the plain text                                                                  |

`compose-mail.ts` makes three things from the parts: the subject, the plain text and the document of the
layout. What a part looks like comes from its **type**, never from its words, so a translated mail is laid out like
the English one. `LaidOutMailTransport` uses `MailMessage.document` when it is there; `readMailText` stays for
mails without parts and for campaign emails.

`parts/*.ts` may only `import type`: the translation kit reads these files without a build.

## Edited texts (ADR-0075)

The default stays in code. An edit is a row of `notifications.mail_texts`; no row means the default.

- **Shape** (`edited-text.ts`): `{ texts, removed, added }`. `texts` has the words of every editable part, also of the ones
  that did not change; `removed` the default paragraphs that are left out; `added` up to three paragraphs
  (`added-1` to `added-3`, each `after` a part of the default). Locked parts are never in it.
- **Checks** (`checkEditedText`): the parts and locks of today's code, the slots, 100 characters for a subject and 600 for
  a part, no line break or hidden character. A removable paragraph is unlocked, has no slot it must keep and is not marked `keep`. No
  paragraph stands between two parts that belong together. Mails with the topic `security` neither gain nor lose one. It answers every
  problem, so the API uses the same function. What the words may say is the next section.
- **Reading** (`mail-texts-in-force.ts`): inject `MAIL_TEXTS`, `await mailTexts.inForce(market)` **before** opening a unit of
  work, and pass the answer to `composeInForce` (`compose-in-force.ts`; in `notifications` through `renderMail`). It never
  throws: a failed read, one of more than 2 seconds or a text that does not fit means the whole default mail. The texts
  are remembered 15 seconds per process, so a change is in force within that time.
- **Needs attention** (`mailTextAttention`): `misfit` (the default is sent) or `default-changed` (the edit is sent, but the
  code's words changed since). Worked out at every read, never stored.
- **Log**: `mail.texts.misfit` and `mail.texts.read-failed`, with ids and codes, never a word of a text.
- An edited mail is sent in English in every language until translations follow the edited text (1.3).

Tables: `mail_texts` (in force, draft, `version` for concurrent editors, `revision` of the last publish),
`mail_text_revisions` (append-only by rights and trigger; `published`, `reset`, `all-reset`) and `outbox`.
The database refuses a second row for a mail without states too (`NULLS NOT DISTINCT`). `down.sql` refuses while a text exists.

## What an edited text may say (`content-rules.ts`, PR 1.1)

Only what an admin wrote is checked: a sentence that the default has in the same part always passes. Words are compared after NFKC
and case folding, with look-alike letters refused outright: each sentence alone, and three neighbouring sentences together across parts.

| Code (stops a publish)   | Refused                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `content.letters`        | Letters and signs outside plain English, letters in boxes; accents are allowed and read as none                                               |
| `content.address`        | Links, domains (also "dot com"), email addresses, handles, phone numbers, chat apps          |
| `content.markup`         | HTML, entities, Markdown links                                                               |
| `content.secret`         | Asking for a password, sign-in code, pickup code or card details                             |
| `content.reply`          | Asking for an answer to a mail that nobody reads                                             |
| `content.warning-undone` | Words that cancel a safety line                                                              |
| `content.brand`          | Another spelling of Mondapac                                                                 |
| `content.claim`          | Certification words (halal, organic and the others of the shared list, ADR-0010)             |
| `content.advertising`    | An offer in a mail that is not marketing                                                     |

Warnings (`subject.long`, `content.exclamation`, `content.emoji`, `content.promotional`) never stop a publish.

The rules are a help against mistakes and the easy abuse, not proof: words can be put in another way. What stands behind them is the
protected key, the two-step code, the notice to every publisher, the history and the emergency return.

## The API (PR 1.1)

`notifications/admin/mail-texts`, for admins (`admin-mail-texts.controller.ts`). `state` is null, or left out of a query, for a mail
without states.

| Route                                    | Key             | What it does                                                                                    |
| ---------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------- |
| `GET /`                                  | `view`          | Every mail and state with `editability`, `subject`, `version`, `isEdited`, `hasDraft`, `attention`, `changedByName`                    |
| `GET /:mail?state=`                      | `view`          | The default's parts, the text in force, the draft with its problems, `version`, `lastChanged`   |
| `GET /:mail/history?state=&before=`      | `view`          | Who changed the text in force, when, the note, and the words before and after; 20 a page        |
| `PUT /:mail/draft`                       | `edit`          | Saves any words and answers what is wrong with them                                             |
| `POST /:mail/draft/reset`                | `edit`          | Writes the default in the draft; a publish of it puts the mail back on its default              |
| `POST /:mail/draft/restore`              | `edit`          | Writes a revision of the history in the draft; one of an older default says so (`isBaseChanged`)                                                   |
| `POST /:mail/draft/discard`              | `edit`          | Throws the draft away                                                                           |
| `POST /:mail/publish`                    | `publish`, code | Puts the draft in force                                                                         |
| `POST /return-all`                       | `publish`, code | The emergency return: every mail back on its default at once                                    |

- **Keys**: `notifications.mail-text.view`, `.edit` and the protected `.publish`. `edit` and `publish` need `view` too. None is in a
  default role: the Viewer role is at its limit of 40 keys (FE-20261226-viewer-role-email-texts). The Platform Administrator has all three; give them to others in a custom role.
- **Versions**: every change names the `version` that the screen read (0 before the first draft). A stale one is
  `notifications.conflict` with `lastChanged`.
- **Publish** checks, in this order: the switch of the Market, the version, the draft, its problems, the default the draft was
  written against (`-default-changed`: save it again), whether it changes something, `small-fix` (refused when a slot or a
  paragraph changes), ten publishes an hour for one admin, and last the two-step code. The code is for
  `publishSubject` of the draft: mail, state, version and a hash of the words. A changed draft needs another code.
- **The hourly limit** is counted without a lock, so publishes sent at the same moment can pass it by a few. Each needs a two-step code of its own.
- **"Keep my text"** after the default changed: save the same words again and publish them. They then stand against the new default.
- **Second look**: a publish opens a review in Admin Inbox › System requests (kind `notifications.mail-text`, area `content`, high
  risk) when the Market reviews that area, which is off by default. A rejection puts the text before it back, or the default
  while the switch is off; the draft stays. Who rejects needs the publish key too, and the text it puts back counts for that admin's
  hourly limit. Words that do not fit in a review are cut with a mark (`isShortened`): the history has them all. A rejection
  is `changed-since` when other words, or a later default, are in force.
- **Emergency return**: works while the switch is off, has no hourly limit, empties misfits as well, and keeps the drafts. It does not close open reviews: who
  rejects the review of an earlier reset puts the text before that reset back.
- **Told**: every admin with the publish key, the author too, gets the mail `notifications.mail-text-changed` (at most once) and a panel notice
  (`admin.mail-text-changed`). The return of every mail is told once. Neither has a word of the text.
- **Events**: `notifications.mail-text-changed.v1` (one per text, also in a return) and `notifications.mail-texts-returned.v1`. They
  carry the row, never the mail's id, the words or a person.
- **Audit**: `notifications.mail-text.draft-saved`, `.draft-discarded`, `.published` and `notifications.mail-texts.returned`, with versions and codes only.
- **Switch**: Market configuration `notifications.mailTexts.editing`, off when it is missing. Off, no new words come in force
  (a rejected review puts the default back); what is in force is still sent.

## Preview and test (PR 1.5)

Code: `application/mail-text-preview-flow.ts`. Both compose with the renderer of the real mails and with the `samples` of the registry:
nothing reads an order, a customer or a seller. Both work while the Market's switch is off.

| Route                 | Key             | What it does                                                                                       |
| --------------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| `POST /:mail/preview` | `view`          | Lays a mail out. Stores, sends and audits nothing. A POST because the words on the screen are in it |
| `POST /test`          | `view` + `edit` | Sends 1 to 10 mails to the calling admin's own address                                             |

**Preview.** Body `{ state, source, text, language }`.

- `source`: `written` (the unsaved words in `text`), `saved` (the draft, else what is sent now), `in-force`, `default`. `from` in the answer says
  whose words it shows.
- Words with problems are shown too, with `problems` and `warnings`. Locked parts always come from the code.
- `language` is one of `languages`: the Published ones for a customer mail, else only the Market's default. The answer's `language` is the one
  the mail is really in: the default when a part has no translation, and for every edited text until 1.3, as in a real send.
- `html` is a string in JSON, never a page of the API. It is null in a Market without HTML mail. **The panel must show it in a sandboxed frame without scripts.**
- An unsubscribe page or contact address that the Market has not set up stays visible as `{unsubscribeUrl}` or `{contactEmail}`.

**Test.** Body `{ mails: [{ mail, state }] }`. It takes no address: the mail goes to the confirmed address of the session's own account
(`identity.ownAdminEmail`), and the answer does not name it.

- It sends the saved draft, or what is sent now when there is none, in the default language. Unsaved words are not tested: save first.
- The subject starts with `[Test]`, and the first line of the mail says that it is a test with examples. Codes and links are made up; the unsubscribe
  link has the token `sample`, which is of nobody.
- The answer is 200 with an outcome for each mail: `sent`, `problems`, `not-ready` (no typed parts yet), `sender-unconfigured` (a marketing mail
  before Business details, the unsubscribe page and the contact address are there), `limit` (with `retryAt`), `not-sent`, or `unknown` (it may still arrive).
- **Limit**: 20 mails an hour for one admin in one Market, counted in PostgreSQL. When the count cannot be read, nothing is sent. It uses the class
  `campaign-email-sample` with a subject of its own, so campaign samples are counted apart and no migration was needed.
- **Audit**: `notifications.mail-texts.tested`, written before the first mail leaves: how many mails, how many drafts, and the ids of the edited texts.
  No address and no word of a text; the ids and outcomes of the mails are in the log line `notifications.mail-text-test.done`.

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

- The table key and the read port of edited texts hold a **state id**, null for a mail without states. The first mail whose parts differ per state (seller welcome, 1.2) gives `MailState` its own `texts`.
- `body-carry-over.ts` leaves optional parts out of the old English, which is right for `order-shipped` only. A
  mail whose old body had the optional rows in it (`welcome-offer`, 0.3) needs an explicit list instead. The
  fingerprint test shows it.
- A translated marketing mail with an untranslated footer has an English footer (0.3: the footer is one more required text).
- Texts under `identity.mail.common.*` are shared by several mails: give a part an optional key of its own (1.2).
- A translated safety line or a web address in a part is not held for a second person yet (1.3).
- `cart-reminder-second` has no heading part: the layout shows the subject. The editor must say so.

- **1.2.** A mail with states has its state in the translation key (`<mail id>.<state id>.<part id>`). Paragraphs are fixed only for the
  topic `security`: decide for the `account` mails with a code or link (confirm email, confirm email change, existing
  account, invitations), and lock their safety lines.
- **1.3.** The relay marks an event as published although nobody listens yet: catch up once from `mail_texts`. Events come in any
  order, and drafts raise `version` too. So keep the last handled `revision` (it has no gaps); on an event read every revision after it up to the
  current one, and keep the translations only when every one of them is a `small-fix`. The event names the row only. `notifications`' own
  subscriber reads the row and its revisions, and calls a system method of the `languages` facade, as `syncPageTexts`
  does: `languages` never imports `notifications`.
- **1.5 and 1.6.** `notifications.module.ts` has the pattern (`mailTextProvider`). 1.6 adds the routes above to the admin panel's
  allow-list (`apps/admin/src/server/bff.ts`) with its guard test, the name of the email and a link to the panel notice (`textId`), and the
  page to `subjectHref` of System requests. The list has the subject only of mails with typed parts. Switch `mailTexts.editing` on only when the page and 1.3 are live.
- **1.6 and 1.7, preview and test.** Add both routes to the panel's allow-list. Show `html` with `srcdoc` in an `iframe` whose `sandbox` is empty, and check that
  the panel's CSP lets the frame load the logo of the mail (`assetBaseUrl`). Phone and desktop are the width of the frame. Mails are light only
  (email standard), so dark is the surface around the frame. Take the address that a test goes to from the panel's session.
- **1.3, preview.** Once translations follow an edited text, `sampleMail` must give them to `composeInForce`; until then an edited text shows in the default language.
- **2.x.** A new typed marketing or security mail: read `content-rules.ts` first. Advertising is allowed by the family `marketing` only.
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

- The reason of a refund (`{reason}`) is an English phrase inside a translated mail, as before
  (FE-20261206-language-mail-reason-words).
- The label above the heading, the footer line and "Need help?" of the frame are English in every language, as before
  (FE-20261225-mail-frame-translated).
- A tracking button of an outside carrier has no link in the HTML, in every language, as before
  (FE-20261225-mail-tracking-button-dead).
