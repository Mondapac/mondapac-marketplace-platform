# ADR-0075: Edited Email Texts: the Default Stays in Code, the Edits Live in `notifications`

**Status:** Accepted, 2026-12-25 (owner decision). The project owner chose that every platform mail gets an
editor, decided which security texts stay locked, and said «ساخت» (build) on 2026-12-25 (design
`design/admin/email-texts/email-texts-v3-fa.html`, project files). Reviewed on the pull request that carries
this text (reviewers listed there).
**Applies, without a change:** ADR-0002, ADR-0006 (outbox), ADR-0008 (boundaries), ADR-0009, ADR-0018, ADR-0068.
**Relates to:** `docs/design/email-standard.md`, `docs/modules/notifications/mail-texts.md`.

## Context
- The words of 91 mails are in code, spread over ten modules. Changing one needs a release.
- A mail must go out. A sign-in code or a refund notice that waits for a table, or that arrives half edited, is
  worse than one with the standard words.
- The code changes too. A text that was right when an admin wrote it can miss a part, or name a slot that is
  gone, after a release.
- `platform/mail` sends for every module and may import none. Mails are composed in the modules.

## Decision

### 1. The default stays in code
1. The registry (`platform/mail/texts`) holds the default of every mail: its parts, their types, locks, slots and
   English words. The database never holds a copy of it. No row means the default.
2. An edit is stored **whole**: the words of every part that may be edited, the paragraphs that are left out, and up to
   three added ones. Locked parts are never stored. They always come from the code, so a safety line, the label
   of an amount or a promise cannot be changed by whoever can write the table.
3. With an edit goes the **fingerprint** (SHA-256) of the default it was written against. When the code's words change,
   the edit stays in force and the mail is marked for attention.
4. The unit of editing is a mail **in one of its states**. `state_id` is null for a mail that says one thing only.

### 2. The tables are in `notifications`
1. `mail_texts` (one row per Market, mail and state: what is in force, the draft, the version), `mail_text_revisions`
   (what was in force, append-only) and `outbox`.
2. Why one module and not each mail's own: one editor, one history, one emergency return for all mails, and the
   rules about who may publish are written once. Why this module: messages to people are its subject. `languages`
   owns translations, which follow a text; `settings` owns values, not texts with a draft and a history.
3. The history is append-only by rights **and** by trigger, for the owner of the tables too. A row of `mail_texts` is never
   deleted: a reset empties it, and its history stays.

### 3. Modules read through a port
1. `platform/mail` declares the store and gives every module `MAIL_TEXTS`. `notifications` implements the store
   and `app.module.ts` binds it, as it binds the company details of the footer. No module imports `notifications`
   for a mail text.
2. The answer is a whole mail with the edited words, or null for "send the default". `composeInForce`, also in
   `platform/mail`, takes that answer and the state as required arguments, so a new mail flow in any module cannot
   forget them, and the rule about translations (decision 5) is written once.
3. `MAIL_TEXTS` never throws and never holds a mail for long. A read that fails or takes more than 2 seconds answers
   "no edit", and for the next 2 seconds nobody asks again.
4. A Market's texts are remembered for 15 seconds per process, counted from the start of the read, and mails that ask
   at the same time share one read. While reads succeed, a publish, a reset and the emergency return are therefore in
   force everywhere within 15 seconds, without a message between processes. When reads fail, the default is sent.
5. The six security mails of admins are view-only and never ask. The checks refuse an edit for them as well.

### 4. An edit that does not fit is not used, and the whole mail falls back
1. The checks that run when a text is saved and published run again when it is read. What the store holds is input,
   not something to trust.
2. One part that does not fit sends the **whole** mail back to its default. A mail that is half edited and half default could
   say two different things.
3. The mail is marked "Needs attention". The mark is worked out from the text and the code, so it is never stale and nothing
   has to be stored for it. The log names the mail and the reason, never the words.

### 5. Translations
A translation belongs to the English it was made from. Until translations follow the edited English (PR 1.3 of the plan) an
edited mail is sent in English in every language. The editor (PR 1.1 on) says so before a publish.
Since PR 1.3 the keys of the mail hold the English in force, and the code's own beside it. A small fix keeps the translations, any
other change makes them Changed, and a mail uses only translations made from the words it is sent with.

The state is part of a text's identity in the translations too: the key of a mail with states is
`<mail id>.<state id>.<part id>`. PR 1.2 adds the rule and PR 2.1 brings the first such mail; a mail without states
keeps `<mail id>.<part id>`.

## Alternatives
- **Copy every default into the table at a release.** One place to read, but every release needs a merge between the code's and
  the admin's words, a failed read has nothing to fall back on, and a new mail does not work before its row exists.
- **Store only the parts that changed.** Smaller rows, but a release could change the sentence beside an edited one, and
  nobody would have read the two together.
- **Fall back part by part.** Fewer mails lose their edit, but the result is a mail nobody wrote.
- **A table in each module.** No port, but ten histories, ten sets of rights and no single emergency return.
- **Read at every mail, without a cache.** Immediate, but a campaign of 10,000 reminders asks 10,000 times.

## Consequences
- Nothing changes for a reader until an admin publishes: there is no row, and the mails are the same bytes as before.
- A process makes at most one small read per Market in 15 seconds while reads succeed.
- A mail that is sent within 15 seconds of a publish may still carry the old words.
- A flow must ask before it opens a unit of work. Inside one the answer is not reliable: the edit when it happens to be
  remembered, otherwise the default and a line in the log.
- Renaming a part, changing a slot or adding an editable part in code sends edited mails back to the default until an admin has
  looked. A release that does so says it in its notes.
- The content checks (links, code requests, claim words, advertising words) and the permissions come with the editor's API
  (PR 1.1). They belong in the same function, so that they hold at the read too. **No writer of these tables merges
  before them.**
- The database keeps the history unchangeable, not complete: the use case writes a text and its revision in one unit.
