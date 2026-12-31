# Mail registry and typed parts

Email texts plan PRs 0.1 and 0.3 (25 December 2026), 2.2, 2.3 and 2.4 (26 December 2026). Every mail the platform sends is in one
registry. Every customer mail that `notifications` sends is cut into typed parts: 19 about orders, cart reminders and
review requests (0.1), then the five automatic emails and the mail about the points program (0.3). So are the 15 mails
of `catalog` to sellers (2.3), the nine of `certification` and the eight of `sellers` (2.4; two of them sign-up PR 1.4, one tax PR 1.2), and
the nine of `notifications` to sellers, admins and support (2.2). So are the nine account and sign-in mails of a customer (1.2)
and the 23 account mails of sellers, admins and agents (2.1). No text of a mail changed. PR 0.2 added
the store of edited texts and the port that reads it (ADR-0075). PR 1.1 added the API to edit
them, PR 1.5 the preview and the test, and PR 1.3 lets the translations follow the edited English. The list of the page is PR 1.6, the editor 1.7, and publishing and the history 1.8. Publishing is off until it is switched on (`mailTexts.editing`).

Code: `apps/api/src/platform/mail/texts/`.

## The registry (`mail-registry.ts`)

`MAILS` lists the 96 mails with their id, recipient (`customer`, `seller`, `admin`, `agent`), topic, when they are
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

| Field      | Meaning                                                                                                                                                                             |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lock`     | Why nobody may edit it: `data` (labels of values), `safety`, `shared` (said by several mails, or the layout goes by its words), `condition` (a promise or limit); `null` = editable |
| `slots`    | The `{slots}` its text may use, and the ones it must keep. The composer fills no other; a translation that breaks this is not used                                                  |
| `value`    | For a value part (fact, items, amount, count, code, button): the slot with the value. The value is always locked, also a button's link; the text is only its label                  |
| `optional` | Left out when its value is empty (tracking number); a text, when a slot it must keep has no value (the reason of an admin, the store credit lock)                                   |
| `key`      | The whole translation key of a sentence that several mails share (`identity.mail.common.*`); its English is the same in each, else the manifest build fails                         |
| `apart`    | A code under a sentence with its own colon: a paragraph of its own                                                                                                                  |
| `keep`     | May be reworded but not left out: a locked part speaks of it, or the mail makes no sense without it                                                                                 |
| `gap`      | `line` or `space`: it stands right under, or in the line of, the part before it in the plain text                                                                                   |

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

A text part of the type `row` is "Label: words" and is shown like a fact: its first colon ends the label. A text without a
colon is a plain paragraph.

**English mails.** Mails to sellers, admins and agents are in English in every Market, so their parts are in
`english-parts/`, which the translation kit does not read: they get no translation key. `TRANSLATED_MAILS` holds the
mails of `parts/` (the carry-over reads it), `TYPED_MAILS` all that always say the same.
`english-parts/common.ts` has the parts that several modules use, and `englishMail` (`compose-in-force.ts`) composes such a
mail for its module.

**A mail whose states say different things** has its parts in `MailState.texts`, and `texts: null` for the mail as a whole. Ask
`mailTextsOf(mail, state)` and `stateIdsOf(mail)` instead of reading `TYPED_MAILS`; `MAILS_WITH_PARTS` lists both kinds.
`composeInForce` throws for a state the mail does not have.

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
- `tax-correction` (tax section PR 1.6, the 16th): `{yourProducts}` and the list `{products}` as in `missing-details`; the
  tax categories are written as words from their codes. What the change does and does not touch is locked. The reason is
  not in the mail: the seller reads it in the product's history.
- Locked (`shared`): "Reply to this email" of `missing-details` and `tax-correction`. The footer looks for these words in the body
  (`render-mail.ts`) and else says that replies are not read.
- The layout no longer reads a reason: one with words such as "do not share" was shown as a security notice and is now a
  plain paragraph. The plain text is the same.

The nine mails of `certification` (PR 2.4) are composed in `certification/application/seller-mails.ts`:

- Open is only the sentence that says where the seller goes next. The subject, the heading, the decision, until when a certificate
  counts, what the offers show and how the certification comes back are locked (`condition`): they follow the claim rules (ADR-0019).
- `approved`, `revoked`, `expired`, `issuer-derecognised` and `issuer-added` have no open part at all, so no edit is read for them (`EDITABLE_MAIL_IDS`).
- `paragraphs: 'fixed'` in the registry: an edit neither adds nor leaves out a paragraph, because an added one could promise a
  badge. `catalog.certificate-expiry` is fixed as well.
- `{submitWhen}` of `expiry.warning` is an English phrase ("by 2026-12-17", or "now" once that day has come). `{type}` is the code of the type.
- The reason is the Market's label of the reason code. An approval and an added issuer have no line for one.

The nine mails of `sellers` (PR 2.4; `area-waiting-confirm` and `area-open` of seller sign-up PR 1.4; `application-reminder` of PR 4.1; `tax-difference` from tax section PR 1.2) are composed in `sellers/application/seller-mails.ts`:

- `application-receipt` has two states, `first` and `again`, each edited on its own.
- Locked (`condition`): the subject, the heading and the decision of `changes-requested` and `activity-request.*`, what we have and will do, what a change does while the seller waits, what stays saved, what the
  store may offer, what Write with AI is, what it is given and how to have it switched off. Locked (`safety`):
  the seller decides about the text of Write with AI and checks its claims.
- `application-receipt` and `changes-requested` have `paragraphs: 'fixed'`: an added one could give a reason or promise an answer time.
  The promise itself is the locked optional part `answer-by`: code fills in the day, and it is left out without a due time.
- `changes-requested` has no slot but its link: it never says which part needs a change or why (ADR-0071 decision 1.7).
- `application-reminder` has two states, `unfinished` and `ready`. It is the one mail with two links: the way to go on, and "Stop these reminders",
  which the owner approved with the text (30 Dec 2026). The step is filled in by code.
- `area-waiting-confirm` and `area-open` go to a person without an account. Both have `paragraphs: 'fixed'`, and what we do with
  the address (one email, then it is deleted; 48 hours) is locked (`condition`): it is what the person agreed to.
- `tax-difference` (the business register gives another GST answer) has three states: `warns`, `may-close` where the difference closes the store
  for buying at the date, and `closed` where buyers cannot buy already. All its sentences are locked, and it names neither answer: both are on the seller's page after signing in. The optional part
  `settle-by` is left out when the day is over.
- An activity is always shown as a fact, and a reason always as plain paragraphs, one per line. Before, an activity whose name ended in a full stop
  was shown as a sentence, and a reason with words such as "do not share" as a security notice. The plain text is the same.

The mail to a customer whose store credit was settled (`parts/credit-mails.ts`, `credit-settled`) is composed in
`notifications/application/credit-settled-mail.ts`. The amounts are optional facts: the promotional credit given up, and either the refund
credit paid back or the refund credit given up. Its last line, "If you did not agree to this…", is the security notice. The amounts are read when the
mail is made, not from the event. `credit-taken-back`, in the same two files, tells a customer that an admin took store credit back, whoever gave
it: what was taken, what is left now, and that a person looks again when they write to us. The owner approved its words on 30 Dec 2026; it never
says the reason. All its sentences are locked (`safety`).

The nine mails of `notifications` to sellers, admins and support (PR 2.2) are composed in `notifications/application/seller-mails.ts`
(five) and `admin-mails.ts` (the two alerts, the contact form and the mail about a changed text):

- Locked (`condition`): the dispute mail's subject, heading and what is on hold, that a new order is paid, that buyers can only order what is in
  stock, where the store stands and what follows our review (`seller-no-product-yet`), what we email and how often, why an admin gets an
  alert, that we never ask for bank details by email (`seller-payout-account-reminder`), and that support answers a shopper at the address in the mail (a reply to the mail itself reaches nobody). Locked (`safety`): "If you did not expect this change" of `seo-indexing-changed`.
- `{headline}` and `{summary}` of the two alerts, `{state}` ("on" or "off") and `{about}` of the contact form ("Refund, order MP-…") are English
  phrases of the code. The editor shows them with their sample.
- `paragraphs: 'fixed'`: `seller-order-disputed` and `seo-indexing-changed`. A paragraph beside the hold or the warning could undo it.
- Marked `keep`: the opening of `seller-first-product-live`, `seller-payout-account-reminder` and `support-message`, and the next step of `seller-no-product-yet`.
- The message of the contact form is the shopper's own text: locked, a paragraph for each line, and no added paragraph can stand beside it.
- The layout no longer reads what a person typed (a product name, the name and the message of the contact form). Before, a line
  "Label: link" could become our button, "Label: value" a fact, and what followed a line `--` in a message was cut off, also in the plain
  text. All of it is now shown as typed. The three mails with such words have the footer line as a part, so "reply to this email" in
  them no longer changes it.
- `mail-text-changed` (`admin-mails.ts`) has every part locked and never reads an edited text: it is view-only, so that whoever takes over an
  admin's account cannot disarm it.

## Edited texts (ADR-0075)

The default stays in code. An edit is a row of `notifications.mail_texts`; no row means the default.

- **Shape** (`edited-text.ts`): `{ texts, removed, added }`. `texts` has the words of every editable part, also of the ones
  that did not change; `removed` the default paragraphs that are left out; `added` up to three paragraphs
  (`added-1` to `added-3`, each `after` a part of the default). Locked parts are never in it.
- **Checks** (`checkEditedText`): the parts and locks of today's code, the slots, 100 characters for a subject and 600 for
  a part, no line break or hidden character. A removable paragraph is unlocked, has no slot it must keep and is not marked `keep`. No
  paragraph stands between two parts that belong together. Mails with the topic `security` or `paragraphs: 'fixed'` neither gain nor lose one. It answers every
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

## The mail about new Terms of use (`parts/legal-mails.ts`)

`notifications.terms-change` tells a customer that a new version of the Terms of use was published and from which day it
applies (`docs/modules/legal/buyer-terms.md`). It needs no marketing consent. It is sent only while the rule
`buyer-terms-notice` says so.

## The account mails of sellers, admins and agents (`english-parts/account-mails.ts`, 2.1)

15 mails of sellers, 7 of admins and 1 of agents, with the same rule as the customer's: only a sentence that helps the reader is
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
- `seller-sign-up-code.seller` is the customer's code mail (`codeMail`) with its own words, all locked. Its family stays `account`.
- The six security mails of admins are view only, have no open part, and are composed without asking the store.
- The parts that customers, sellers and admins share are the same constants of `parts/account-mails.ts`. The six shared lines
  are also in `config/locales/en/identity.json`; a test keeps them equal.
- A Market with another default language sends them in that language, as before: its `identity` catalogue needs a key for every
  part, with the state in it (`identity.mail.welcome.seller.approval.help`), and the API does not start without one.
- The layout no longer reads a reason. One with words such as "requested on" or "if this was not you" turned the paragraph into
  small print or a warning, and a line such as "Verify: https://…" became a button; now it is always plain, one paragraph for
  each line. The plain text is the same.

## What an edited text may say (`content-rules.ts`, PR 1.1)

Only what an admin wrote is checked: a sentence that the default has in the same part always passes. Words are compared after NFKC
and case folding, with look-alike letters refused outright: each sentence alone, and three neighbouring sentences together across parts.

| Code (stops a publish)   | Refused                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| `content.letters`        | Letters and signs outside plain English, letters in boxes; accents are allowed and read as none |
| `content.address`        | Links, domains (also "dot com"), email addresses, handles, phone numbers, chat apps             |
| `content.markup`         | HTML, entities, Markdown links                                                                  |
| `content.secret`         | Asking for a password, sign-in code, pickup code or card details                                |
| `content.reply`          | Asking for an answer to a mail that nobody reads                                                |
| `content.warning-undone` | Words that cancel a safety line                                                                 |
| `content.brand`          | Another spelling of Mondapac                                                                    |
| `content.claim`          | Certification words (halal, organic and the others of the shared list, ADR-0010)                |
| `content.advertising`    | An offer in a mail that is not marketing                                                        |
| `content.fixed-offer`    | Amounts, percentages and, in marketing, dates typed by hand: the platform fills them in         |
| `content.payment` | Asking to pay, a fee, a deposit, a debt; in mails about an account, a product, a certificate or our own work, any word about paying |
| `content.decision` | In a mail about an account, an application or a certificate: what was decided or what the seller may now do ("approved", "sell"). Only the locked parts say it |
| `content.reason` | In a mail with a locked line for the reason of an admin: another reason ("because", "the reason from Mondapac") |
| `content.badge` | A badge, in any mail. In a certificate mail also what the certificate counts for, what the offers show, or that nobody has to renew |

A text needs a word: one of signs alone (".", an emoji) is `part.blank`.

Warnings (`subject.long`, `content.exclamation`, `content.emoji`, `content.promotional`) never stop a publish.

The rules are a help against mistakes and the easy abuse, not proof: words can be put in another way. What stands behind them is the
protected key, the two-step code, the notice to every publisher, the history and the emergency return.

## The API (PR 1.1)

`notifications/admin/mail-texts`, for admins (`admin-mail-texts.controller.ts`). `state` is null, or left out of a query, for a mail
without states.

| Route                               | Key             | What it does                                                                                                        |
| ----------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET /`                             | `view`          | Every mail and state with `editability`, `subject`, `version`, `isEdited`, `hasDraft`, `attention`, `changedByName` |
| `GET /:mail?state=`                 | `view`          | The default's parts, the text in force, the draft with its problems, `version`, `lastChanged`                       |
| `GET /:mail/history?state=&before=` | `view`          | Who changed the text in force, when, the note, and the words before and after; 20 a page                            |
| `PUT /:mail/draft`                  | `edit`          | Saves any words and answers what is wrong with them                                                                 |
| `POST /:mail/draft/reset`           | `edit`          | Writes the default in the draft; a publish of it puts the mail back on its default                                  |
| `POST /:mail/draft/restore`         | `edit`          | Writes a revision of the history in the draft; one of an older default says so (`isBaseChanged`)                    |
| `POST /:mail/draft/discard`         | `edit`          | Throws the draft away                                                                                               |
| `POST /:mail/publish`               | `publish`, code | Puts the draft in force                                                                                             |
| `POST /return-all`                  | `publish`, code | The emergency return: every mail back on its default at once                                                        |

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
- **`translationLanguages`** of `GET /:mail`: in how many added languages the mail has a translation, in any status. 0 for a mail that is
  sent in English only, null when nobody can count them now. The panel says "Translations (N languages)" and never names them.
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

| Route                 | Key             | What it does                                                                                        |
| --------------------- | --------------- | --------------------------------------------------------------------------------------------------- |
| `POST /:mail/preview` | `view`          | Lays a mail out. Stores, sends and audits nothing. A POST because the words on the screen are in it |
| `POST /test`          | `view` + `edit` | Sends 1 to 10 mails to the calling admin's own address                                              |

**Preview.** Body `{ state, source, text, language }`.

- `source`: `written` (the unsaved words in `text`), `saved` (the draft, else what is sent now), `in-force`, `default`. `from` in the answer says
  whose words it shows.
- Words with problems are shown too, with `problems` and `warnings`. Locked parts always come from the code. A view-only mail can be shown and
  tested with its default words; any other words for it have the problem `mail.view-only`.
- `language` is one of `languages`: the Published ones for a customer mail, else only the Market's default. The answer's `language` is the one
  the mail is really in: the default when a part has no translation that follows the words shown, as in a real send.
- `html` is a string in JSON, never a page of the API. It is null in a Market without HTML mail. **The panel must show it in a sandboxed frame without scripts.**
- Rows that the platform writes (`rows`, for example of the points mail) are samples in English, also in a translated preview.
- The HTML of the "shipped" mail has no tracking button: the sample address is of no delivery company in `mailLayout.trackingHosts`. The plain text shows the link.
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

## The Emails list (PR 1.6)

Settings > Messages > Emails (`/settings/emails`, `apps/admin/src/mail-texts`) is a super list of the registry. It holds one row for each mail,
or for each state of a mail, by its `mailKey`.

| Route under `notifications/admin/mail-texts` | Key  | What it answers                                                                                                                                             |
| -------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                                      | view | One page: `view`, `q`, `recipient`, `topic`, `text`, `translation`, `editor`, `changedFrom`, `changedTo`, `sort`, `direction`, `page`, `pageSize`, `paging` |
| `GET /counts`                                | view | The number of rows of each view under the search and the filters (the panel sends the filters only)                                                                                       |
| `GET /export`                                | view | The same rows, or the chosen `ids` (200 at most), as CSV or XLSX. `batch.too-large` (413) above the limit                                                   |

- The rows are the registry of the code, about a hundred, so the filters run in memory over one read of `mail_text` and one grouped query of
  `languages` (`outdatedMailKeys`). When `languages` does not answer, the list still opens with
  `isTranslationStateKnown: false`, and the page says so; an export that asks for the translations is refused (503,
  `notifications.mail-text-translations-unknown`). When `identity` does not answer, the list opens without the names of admins.
- **Needs attention** holds a mail whose edited text is not used (`misfit`), whose default changed after the edit
  (`default-changed`), or whose translation is behind (`translation-outdated`). A marketing
  mail counts the shared footer too.
- **What "No outdated translation" does not say**: a translation that is missing or waits for approval is not counted, though the mail
  then goes out in English (FE-20261226-emails-list-missing-translations).
- A mail without typed parts would show "Editing opens soon" and no subject. Since PR 2.1 there is none.
- **Send me a test** takes ten mails at most, and names mails only: the server knows the address of the admin.
- **Reset to default** changes drafts only. A mail with an edited text gets the default as its draft (`draft/reset`), and one without loses its
  draft (`draft/discard`). Each mail is its own request with the version that was read.
- The page says so while `mailTexts.editing` is off. The list is for the view key; the test and the reset need the edit key.
- Saved filters use the list key `admin.notifications.mail-texts`; to share one needs the edit key.

## The editor and the preview (PR 1.7)

`/settings/emails/<mail>?state=<state>` (`email-text-page.tsx`) opens from a row of the list. It saves drafts; publishing and the
history are the next section.

| Route under `notifications/admin/mail-texts` | Key  | What it answers                                                            |
| -------------------------------------------- | ---- | -------------------------------------------------------------------------- |
| `GET /by-text/:id`                           | view | `{ mail, state }` of a stored text; not found for a mail that is gone       |

- A notice (`textId`) and a System request (`subjectRef`) know only the id of the stored text. They link to
  `/settings/emails/open/<id>`, which asks that route and goes on to the email, or to the list.
- The form holds the whole `EditedMailText`, fitted to the parts of today (`startingText`): a new open part has its default words, a part that is
  gone is dropped. The rules are not copied into the panel: after a pause in typing the preview of the words (`written`) answers with their
  problems and warnings, shown beside the field. A code the panel does not know gets a general sentence; a new code needs words in
  `emails.editor.problem` (`email-text.spec.tsx` lists them).
- A locked part is shown as words with the reason (`lock`), a mail nobody edits says why at the top: a security mail to
  admins, a mail about certificates, or every part fixed. Parts with `gap: 'space'` stand together as one paragraph.
- `sellers.changes-requested` and `sellers.application-receipt` have a warning above the fields (ADR-0071): no check knows every way to break the rule.
- **A conflict** (409) keeps the words, reads the other version and compares the two in full. The next save goes over it.
- **A changed default** (`isBaseChanged`, `attention`): the page compares the default with the words; Keep my text saves the same words on the new default.
- **The frame** is a `srcdoc` with an empty `sandbox`, so nothing in it runs or opens. It takes over the policy of the page, so
  `emailImageSource` (`security-headers.ts`) adds the buyer site's origin to `img-src` on `/settings/emails` alone, for the logo. A link to the page
  must load it (no move inside the panel), or the old policy stays: the list, the notices and the requests do.
  A Market whose `assetBaseUrl` is not on `PANEL_STOREFRONT_ORIGIN` shows no logo in the preview.
- The panel server lets 60 KB through for a draft and a preview; the API takes 48,000 bytes.

## Publish, history, reset and return (PR 1.8)

| Where                                    | Route under `notifications/admin/mail-texts` | Key             |
| ---------------------------------------- | -------------------------------------------- | --------------- |
| Publish (`publish-dialog.tsx`)           | `POST /:mail/publish`                        | `publish`, code |
| History (`history-panel.tsx`)            | `GET /:mail/history?state=&before=`          | `view`          |
| Restore, in the history                  | `POST /:mail/draft/restore`                  | `edit`          |
| Reset to default, in More actions        | `POST /:mail/draft/reset`                    | `edit`          |
| Return all, in More actions of the list  | `POST /return-all`                           | `publish`, code |

- **Publish is there** for the publish key while editing is on. It cannot be used while `publishBlock`
  names a reason, which the page says: no draft, not saved, mistakes, a changed default, or the words of now. The API judges it again.
- **The code** is asked by the shared step-up dialog with `publishSubject` as its subject, so it is good for these words only. Closing it leaves
  the publish dialog open.
- **The choice about translations** shows when `translationLanguages` is above 0. It is 0 for a mail that is never
  translated; with null the dialog says that the translations could not be checked. After a change of the default (`attention`) there is no choice,
  only the sentence about it: every publish counts as a changed meaning.
- **A refusal** keeps the draft. The hourly limit names the time from `retryAt`; not-a-small-fix chooses "The meaning changed" and waits for another
  click; a conflict closes the dialog and compares both texts; every other change of the email reads it again and says so.
- **Restore, reset and discard** replace the draft as a whole, each after a question, and never what is sent. The newest version has no Restore.
- **The return of all emails** asks for the number of edited emails first and works without it. It is offered while editing is off too: an
  edited text that was published before stays in force then.

## Translations

- One key per part: `<mail id>.<part id>` instead of `<mail id>.body`, or the part's own `key`. A mail with states has the
  state in it: `<mail id>.<state id>.<part id>` (`mailKey`). The subject key did not change.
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
  `order-ready-pickup.how-to-collect`, `.safety` and `.collect-by` (until when to collect it, only where the platform
  cancels an uncollected part); `order-shipped.tracking-number` and `.tracking-link`;
  `welcome-offer.opening` and `.how-it-works`.
- **Account mails (1.2) are not carried over.** Texts that stayed whole kept their key. Eight bodies were cut inside a line,
  where no rule can tell which words of a translation belong to which part, so their 18 new keys start as Missing and the
  mails are English until someone translates them: `existing-account` (`event`, `help`), `reset-password`
  (`instruction`, `sessions`), `password-changed` (`event`, `sessions`), `confirm-email-change` (`event`, `sessions`,
  `expiry`), `email-change-requested` (`event`, `until-then`), `email-changed` (`event`, `sessions`, `old-address`) and
  `limits` and `never-share` of both codes, all with the prefix `identity.mail.` and `.customer.` before the part. The draft file has
  the Persian and Arabic words of each, cut by hand.
- `scripts/ops-data/translations/draft-fa-ar.json` has the keys of the first 19 mails, not of the five automatic
  mails and `points-change`: translate those too, and `points-ending` (PR 6.7). It has no text where the English changed since the
  draft, so eleven of the 19 still need words: the refund note of the eight refund and cancellation mails, two parts of
  `order-ready-pickup`, and both review requests.

## The account mails in the customer's language (PR 1.4)

- **Whose language.** Two rules, decided by who asked for the mail:

  | Mail | Language |
  |---|---|
  | Sign-in code, confirm email, reset password, "account already exists" | The page the visitor asked from, sent as `language` in the request. Without one: the Market's |
  | Reset password that support sends | The one kept on the account |
  | Password changed, email change requested, confirm the new email, email changed, store credit code | The one kept on the account |

- **A mail a visitor asks for never looks at the language of the account.** Somebody who types another person's address
  must not learn from the mail, the answer or the event that there is an account. The request is recorded alike for every address.
- **How it travels.** `email-code`, `sign-up`, `verification-email` and `password-reset-email` of customers take an optional
  `language`, one of `PAGE_LANGUAGES` (any other: 400, `language` `invalid`). The request then records the `v2` event of
  the mail (`identity.one-time-link-requested.v2`, `sign-up-repeated.v2`, `email-sign-in-code-requested.v2`), in the place of `v1`
  and never beside it, and the subscription `...-in-language` sends the mail. The site leaves `language` out on an English page.
- **The texts.** `identity` imports no module, so it reads the approved texts through the platform port `MAIL_TRANSLATIONS`, which
  `languages` binds. No text, a language that is not Published or a store that cannot be read: the mail goes out whole in the Market's
  language. Nobody waits longer for a code because a translation is missing.
- **One language per mail.** Dates, times and durations are written in the language the words are in, and `ComposedMail.language` names it
  when it is not the Market's.
- Mails to sellers, agents and admins are as before.
- **Release:** all workers first, then the API, then the buyer site. An older worker does not know the `v2` events and loses the
  mail without an alert, and a new API records them as soon as support sends a reset to a customer who has a language. An older API
  refuses `language`, so a page in another language could not ask for a code. **Rollback:** the site, then the API; wait until the
  outbox and the open `...-in-language` deliveries are empty; then the workers.

## The try of the whole path, and the release (PR 2.5)

Tried on 27 December 2026 on the built API, worker, admin panel and buyer site, with PostgreSQL, Redis and a mail catcher.
Persian was set to Published in that throwaway database by hand, because its publish checks cannot be met yet; its texts were the
AI drafts of `scripts/ops-data/translations`. Nothing in the code or the configuration publishes a language.

| Mail | What was done |
| --- | --- |
| Buyer: "Account already exists" | Draft (a real mail did not change), test, publish with the code, real mail, reset. The Persian page got English after "meaning changed", and Persian again once the translation was approved again |
| Buyer: "Shipped", "Ready for delivery", "Order accepted" (preview and test only, no real order) | Small fix kept the translation. Meaning changed, history, restore, discard, a stale version refused |
| Security: "Password changed", "Sign-in code" | View only, a draft is refused. Sent in the language of the profile, and of the page |
| Seller: "Welcome", still needs approval | Draft, test, publish, real mail after a real sign-up |
| All | With `editing` off: published texts are still sent, publishing is refused, "Return all" works and the next real mail has the default |

The panel was walked at 1280 and 390 pixels wide. Not tried: a real order mail (needs Stripe), an email provider, and the logo of the
staging address.

**Release**, in this order. Wait for each step to finish everywhere before the next.

1. The migrations.
2. All workers, then all API nodes. PR 1.4 needs this order, see above.
3. The admin panel, with `PANEL_STOREFRONT_ORIGIN` set to the one plain address of the buyer site, and the buyer site.
4. Give the publish permission by hand to the admins who need it. Only Platform Administrator has it at first.
5. On staging, once, with `editing` on in the staging copy of the Market file only (`MARKET_CONFIG_DIR`): edit, test, publish and return one buyer
   and one seller mail, and preview and test one security mail (they are view only), with the logo in the preview.
6. Last, `notifications.mailTexts.editing` to `true` in the Market's file, in a PR of its own that also removes `offByDefault` from
   `apps/docs/src/content/docs/admin/settings/email-text.md`.

**Rollback:** set `editing` to `false`. That alone does not take a published text back: use "Return all emails to default", which works while
editing is off. Wait 15 seconds, and until the outbox of `notifications` and its deliveries are empty: the translations go back to the default
English through them. Then roll back the buyer site, the panel, the API and the workers (drain the `v2` events first, see above).

Before a second language is published in a Market: FE-20261226-emails-list-missing-translations and
FE-20261227-security-mail-line-in-market-language.

## For a later change

- **A translated mail with states** (none today): `isProtectedMailText` reads the parts of the mail: give it those of the
  state when a state has its own. `composeInForce`, the boot checks and the follow job share `mailKey`.
- The table key and the read port of edited texts hold a **state id**, null for a mail without states. Parts that differ per state are in `MailState.texts`.
- `body-carry-over.ts` lists by name the optional parts that the old English did not have (`NOT_IN_OLD_TEXT`).
- Two open parts name an offer or a date: the subject of `welcome-offer` and the opening of `points-change`. An amount
  typed by hand is refused in both (`content.fixed-offer`, 1.1); a date only in `welcome-offer` (marketing). In `points-change` (account) `{day}` is
  required, but a second date typed by hand is not refused yet. `phrases` have no `lock`: they are locked, and their translations sensitive.
- **2.x.** A new typed marketing or security mail: read `content-rules.ts` first. Advertising is allowed by the family `marketing` only.
- **Next mails.** Put the parts in `english-parts/`, with the builders of `common.ts`, make them `sellerTyped` (or `typed` with a recipient)
  in the registry, and compose them with `englishMail`.
- **Seller mails** (2.x): give a part `holdsNext` when what follows belongs to it, so that no added paragraph can stand between them.
- **Claims in certificate mails.** The last sentence of `certification.decision.approved` is locked, and no paragraph can be added.
  `next-step` stays open in `changes-requested`, `declined` and `not-accepted`: `content.badge` and `content.decision` keep promises out of it.
  In `expiry.warning` and `catalog.certificate-expiry` it is locked: no list of words knows every way to say that nobody has to renew.

## Add or change a mail

1. Add it to `MAILS` and pass its id as `mail` when it is sent. The type check asks for both.
2. Add a sample to `email-standard.spec.ts` (one per state).
3. A new customer mail gets typed parts: a file entry in `parts/`, composed with `renderMail` (`notifications`), which
   asks for the edited texts in force. A mail to a seller, an admin or an agent has its file in
   `english-parts/` and is composed with `englishMail` in its own module.
4. Renaming a part, changing its slots or adding an editable part makes an existing edit of that mail misfit: the
   default is sent until an admin has looked. Say so in the release notes.
5. A changed text changes the snapshot of `test/buyer-mail-parts.spec.ts`. Buyer texts need the owner's OK.
6. Do not change a part's English without a look at `body-carry-over.spec.ts`: its fingerprints are those of the old
   bodies, and an environment that has not synced yet needs them. Once every environment runs this release, the
   carry-over can go (FE-20261225-mail-body-carry-over-removal).
7. A mail that leaves `TRANSLATED_MAILS` but stays in the code: return it to its default first, or an added paragraph keeps its key.

## Known limits

- A sentence that names a password or a code is refused near a word that asks for something, also when that word is "email" in a
  locked sentence. So the open sentence of "Account already exists" cannot name the password in new words. And "your shop" in a seller
  mail gives the advertising warning (FE-20261227-mail-text-content-false-alarms).
- An edited mail is English in a Market with another default language: the texts of the Market's own language are files in
  the code, made from the default words. Since 1.4 the dates and `lang` of such an account mail are English too.
- The reason of a refund (`{reason}`) is an English phrase inside a translated mail, as before
  (FE-20261206-language-mail-reason-words).
- The label above the heading, the footer line and "Need help?" of the frame are English in every language, as before
  (FE-20261225-mail-frame-translated).
- The tracking button links only to the hosts in `mailLayout.trackingHosts` of the Market. A carrier whose host is not
  there (today Mondapac Drive, whose tracking address is not known yet: FE-20261226-mondapac-drive-tracking-host) has no button in the HTML; the plain text has the link.
- `seller-payout-account-changed` (HP-2, 2026-12-31) has fixed paragraphs: a security mail to the owner about every change of the payout account. No admin can
  reword or switch it off; it carries no bank data and does not say what changed.
