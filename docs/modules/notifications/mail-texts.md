# Mail registry and typed parts

Email texts plan PRs 0.1 and 0.3 (25 December 2026) and 2.3 (26 December 2026). Every mail the platform sends is in one
registry. Every customer mail that `notifications` sends is cut into typed parts: 19 about orders, cart reminders and
review requests (0.1), then the five automatic emails and the mail about the points program (0.3). So are the 15 mails
of `catalog` to sellers (2.3). No text of a mail changed. PR 0.2 added the store of edited texts and the port that
reads it (ADR-0075). PR 1.1 added the API to edit
them, and PR 1.3 lets the translations follow the edited English. The page comes with 1.6 to 1.8, and publishing is off until then (`mailTexts.editing`).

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
| `lock`     | Why nobody may edit it: `data` (labels of values), `safety`, `shared` (said by several mails, or the layout goes by its words), `condition` (a promise or limit); `null` = editable                                         |
| `slots`    | The `{slots}` its text may use, and the ones it must keep. The composer fills no other; a translation that breaks this is not used                                 |
| `value`    | For a value part (fact, items, amount, count, code, button): the slot with the value. The value is always locked, also a button's link; the text is only its label |
| `optional` | Left out when its value is empty (tracking number); a text, when a slot it must keep has no value (the reason of an admin)                                         |
| `keep`     | May be reworded but not left out: a locked part speaks of it, or the mail makes no sense without it |
| `gap`      | `line` or `space`: it stands right under, or in the line of, the part before it in the plain text                                                                  |

Three more rules came with 0.3:

- **`rows`** on a text part: lines that the platform writes under the paragraph, always locked
  (`points-change`). A row with a short label ("Gold: 1.75 points…") is shown as a fact, any other as a paragraph.
- **`phrases`** of a mail: the 28 wordings those rows are built from. They are no parts and never edited, but each has a
  translation key (`notifications.points-change.<row>`, unchanged), and the mail is English until all are translated.
- A `paragraph` with `gap: 'space'` goes on in the paragraph before it, so the sentence with the condition can be locked
  and the one before it not (`welcome-offer`).

`compose-mail.ts` makes three things from the parts: the subject, the plain text and the document of the
layout. What a part looks like comes from its **type**, never from its words, so a translated mail is laid out like
the English one. `LaidOutMailTransport` uses `MailMessage.document` when it is there; `readMailText` stays for
mails without parts and for campaign emails.

`parts/*.ts` may only `import type`: the translation kit reads these files without a build.

**English mails.** Mails to sellers, admins and agents are in English in every Market, so their parts are in
`english-parts/`, which the translation kit does not read: they get no translation key. `TRANSLATED_MAILS` holds the
mails of `parts/` (the carry-over reads it), `TYPED_MAILS` all of them.

The 15 mails of `catalog` (PR 2.3) are composed in `catalog/application/seller-mails.ts`:

- The reason an admin wrote stands in one locked line, `Reason: {reason}`, and no other part may use the slot, so it never
  gets into a subject.
- A text with several lines in a slot (`{products}` of `missing-details`) is a paragraph per line in the layout.
- `{offersShow}` ("3 of your offers show") and `{productsNeed}` ("2 of your products need") are English phrases, because
  the verb goes with the number. The editor shows them with their sample.
- Locked (`condition`): all of `certificate-expiry` but its last line (whose certificate it is, what it counts for and what
  happens to the badge follow the claim rules, ADR-0019), "stays on sale" (`category-move`, `missing-details`), the normal
  review (`variant-request.approved`) and "checked by us before they go live" (`topic-suggestion.*`). A lock can be opened
  later; a lock that comes after an edit makes that edit misfit.
- Locked (`shared`): "Reply to this email" of `missing-details`. The footer looks for these words in the body
  (`render-mail.ts`) and else says that replies are not read.
- The layout no longer reads a reason: one with words such as "do not share" was shown as a security notice and is now a
  plain paragraph. The plain text is the same.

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
- An edited mail is sent in English in every language until translations follow the edited text (see Translations).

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
| `content.fixed-offer`    | Amounts, percentages and, in marketing, dates typed by hand: the platform fills them in      |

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
- **`translationLanguages`** of `GET /:mail`: in how many added languages the mail has a translation, in any status. Null for a mail that is
  sent in English only, or when nobody can count them now. The panel says "Translations (N languages)" and never names them.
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

## Translations

- One key per part: `<mail id>.<part id>` instead of `<mail id>.body`. The subject key did not change.
- A mail is sent in the customer's language only when **every** part has a live text (also an optional part that
  this mail does not show) and every phrase, and for a marketing mail the shared marketing footer with its sender,
  link and contact. Under its `--` line the link and the contact must each end a line of their own after a label and a colon (`:` or `：`), or
  the layout cannot make them links. Otherwise the whole mail is English. Only a translated mail names its `language`, which
  sets `lang` and `dir` of the HTML.
- **Translations follow the English in force** (PR 1.3). `composeMail` takes `FollowedTexts`: the texts with the fingerprint of the English
  each was made for (`follows` of the catalogue read). A mail is translated only when every part and phrase follows exactly the words it
  is sent with. Between a publish and its event the mail is English, and it never says two different things.
- **How the event is followed** (`mail-text-translations-flow.ts`). The subscriber `notifications.mail-text-translations` reads the row
  as it is now, finds the last `meaning-changed` revision, or the last one on another default, and hands `languages.syncMailText` the words in force of every unlocked part, the revision and
  `sameMeaningSince`. The job `notifications.follow-mail-texts` does it for every published text when a worker starts and
  hourly: it catches up on texts from before this release, on lost events, and on texts that a release put in or out of force.
  Repeated, late and unordered deliveries end in the same state.
  During a deploy nothing is kept by mistake: `languages` refuses (`older-release`, `catalogue-behind`, the event is tried again) until its keys are exactly those of
  the worker's release, and a text published against another default than the worker's counts as a changed meaning, and so does a reset of one.
  In the first minute of a release the job may log `catalogue-behind` as failed: it tries again after the key sync.
- **What happens to the translations**: a part whose words did not change keeps its translation. For the others, "meaning changed"
  makes them Changed. Small fixes alone since the followed revision move them to the new fingerprint in their status (revision action
  `follow`, by the system), after the checks of a save. A text already Changed is never revived. The return to
  the default, a text that stopped fitting and the emergency return count as a changed meaning, unless a single reset was
  published as a small fix.
- **What is a small fix.** The same parts with the same slots, numbers and negations; the rest is for the admin to judge. The second admin of
  System requests reads the choice (`changeKind`). A text that a small fix makes protected waits for an approval with a code.
- **What a translation may say** (`translation-rules.ts`). A save, an import, an approval, a carry-over and a new release check it against its
  English: `mail.address` (a link, address, message service or long number that the English does not have) and
  `mail.secret` (a code, password or payment detail that the English does not name, or letters of another script). A text over 2,000 characters is refused unread. The word lists are ours; a native
  reader should look at them (FE-20261226-mail-translation-word-lists).
- **Two people and a code.** The translation of a locked sentence, of every text of a security mail, of a phrase and of any text whose
  English names a code, a password, a bank or payment details is `sensitive`: somebody other than the author approves it
  with a two-step code (`languages.mail-translation.approve`). The refusal names the subject the code is for. One approval takes all the keys of a row of the list
  (`keys`), because several mails share a sentence. An AI draft is approved by one person, with the code when it is protected. A bulk approval leaves these texts out.
- **One-time carry-over** (`body-carry-over.ts`, `languages/application/key-moves-flow.ts`). The first key sync of
  this release cuts an existing translation of a `.body` key into the new keys, in the same unit that makes the old key
  Obsolete. It does so only when the stored English is exactly the one the code had (fingerprint) and the
  paragraphs and lines match one to one; else the parts are Missing. Status, author, approver and AI mark are kept and never
  raised, and each copied row has an audit row (`languages.translation.carried-over`). A piece that today's checks refuse stays Missing.
- Parts that nobody can cut from an old text are Missing after the carry-over, so eight mails are English until
  someone translates them: the refund note and "other sellers" of the five `part-*` mails, how to collect and the
  safety line of `order-ready-pickup`, the tracking number and link of `order-shipped`, the opening of
  `welcome-offer` and how its discount works. Release step: after the first
  key sync, translate and approve these before a language goes live.
- New keys without a carried translation (prefix `notifications.`): `part-cancelled-by-customer`, `part-expired`,
  `part-not-collected`, `part-not-ready` and `part-rejected` with `.refund-note` and `.other-sellers`;
  `order-ready-pickup.how-to-collect` and `.safety`; `order-shipped.tracking-number` and `.tracking-link`;
  `welcome-offer.opening` and `.how-it-works`.
- `scripts/ops-data/translations/draft-fa-ar.json` has the keys of the first 19 mails, not of the five automatic
  mails and `points-change`: translate those too. It has no text where the English changed since the
  draft, so eleven of the 19 still need words: the refund note of the eight refund and cancellation mails, two parts of
  `order-ready-pickup`, and both review requests.

## For the next PRs of the plan

- The table key and the read port of edited texts hold a **state id**, null for a mail without states. The first mail whose parts differ per state (seller welcome, 1.2) gives `MailState` its own `texts`.
- `body-carry-over.ts` lists by name the optional parts that the old English did not have (`NOT_IN_OLD_TEXT`).
- Texts under `identity.mail.common.*` are shared by several mails: give a part an optional key of its own (1.2).
- Two open parts name an offer or a date: the subject of `welcome-offer` and the opening of `points-change`. The check
  before publishing (1.1) must cover both.
- `cart-reminder-second` has no heading part: the layout shows the subject. The editor must say so.
- **1.2.** A mail with states has its state in the translation key (`<mail id>.<state id>.<part id>`). Paragraphs are fixed only for the
  topic `security`: decide for the `account` mails with a code or link (confirm email, confirm email change, existing
  account, invitations), and lock their safety lines.
- **1.2 and later, a mail with states**: the key that `composeMail` uses and `translatedMailKey` (`mail-text-translations-flow.ts`) must be the
  same, `<mail id>.<state id>`. `isProtectedMailText` reads the parts of the mail: give it the parts of the state when a state has its own.
- **1.5.** The preview (`sampleMail`) must pass the catalogue's `follows` with its texts, also for an edited mail: `composeMail` then decides by itself.
- **1.6.** The publish dialog shows the two choices only when `translationLanguages` is above 0; with 0 or null it sends `meaning-changed`. A small fix is the choice that keeps them.
  The two-step code is for the words (`publishSubject`), not for the choice: show the choice in the same dialog. `mailLanguageCount` reads one mail: a list needs one grouped query.
- **1.5 and 1.6.** `notifications.module.ts` has the pattern (`mailTextProvider`). 1.6 adds the routes above to the admin panel's
  allow-list (`apps/admin/src/server/bff.ts`) with its guard test, the name of the email and a link to the panel notice (`textId`), and the
  page to `subjectHref` of System requests. The list has the subject only of mails with typed parts. Switch `mailTexts.editing` on only when the page and 1.3 are live.
- **2.x.** A new typed marketing or security mail: read `content-rules.ts` first. Advertising is allowed by the family `marketing` only.
- **2.1, 2.2, 2.4.** Put the parts in `english-parts/` and make them `sellerTyped` (or `typed` with a recipient) in the registry. The first
  of them moves the small builders of `catalog-mails.ts` (`kept`, `subject`, `reason`) to a file of that folder, and gives
  `sellerMail` of `catalog` and `messageOf` of `notifications` one shared function beside `composeInForce`, with a state id.
- **Seller mails** (2.x): give a part `holdsNext` when what follows belongs to it, so that no added paragraph can stand between them.
- **2.4.** `checkEditedText` is pure and in `platform`: claim words come to it as data, not by a call to `certification`.

## Add or change a mail

1. Add it to `MAILS` and pass its id as `mail` when it is sent. The type check asks for both.
2. Add a sample to `email-standard.spec.ts` (one per state).
3. A new customer mail gets typed parts: a file entry in `parts/`, composed with `renderMail` (`notifications`), which
   asks for the edited texts in force. A mail to a seller, an admin or an agent has its file in
   `english-parts/` and is composed with `composeInForce` in its own module.
4. Renaming a part, changing its slots or adding an editable part makes an existing edit of that mail misfit: the
   default is sent until an admin has looked. Say so in the release notes.
5. A changed text changes the snapshot of `test/buyer-mail-parts.spec.ts`. Buyer texts need the owner's OK.
6. Do not change a part's English without a look at `body-carry-over.spec.ts`: its fingerprints are those of the old
   bodies, and an environment that has not synced yet needs them. Once every environment runs this release, the
   carry-over can go (FE-20261225-mail-body-carry-over-removal).
7. A mail that leaves `TRANSLATED_MAILS` but stays in the code: return it to its default first, or an added paragraph keeps its key.

## Known limits

- The reason of a refund (`{reason}`) is an English phrase inside a translated mail, as before
  (FE-20261206-language-mail-reason-words).
- The label above the heading, the footer line and "Need help?" of the frame are English in every language, as before
  (FE-20261225-mail-frame-translated).
- A tracking button of an outside carrier has no link in the HTML, in every language, as before
  (FE-20261225-mail-tracking-button-dead).
