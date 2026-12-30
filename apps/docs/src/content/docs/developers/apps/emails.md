---
title: Emails
description: How an email is written, checked, seen on your computer and sent.
reviewed: 2026-12-30
sources:
  - docs/design/email-standard.md
  - apps/api/src/platform/mail/mail-transport.ts
  - apps/api/src/platform/mail/texts/mail-registry.ts
  - apps/api/test/email-standard.spec.ts
offByDefault:
  switch: Sending real emails
  where: Settings › Email sending in the admin panel
  before:
    - The Amazon SES account and the domain are ready
    - The privacy page names the service
    - The owner has said yes
---

All emails look the same: one heading, one message, at most one button. A module writes only the words. The frame is added in one place.

## See the emails on your computer

Every email lands in Mailpit: `http://localhost:8025`. Nothing leaves your computer. The worker sends them, so it must run.

To see all emails at once, let the test write them into a folder:

```bash
EMAIL_PREVIEW_DIR=/tmp/mails pnpm --filter @mondapac/api test email-standard
```

## Add an email, step by step

Example: tell a buyer that a pickup order waits for the second day.

1. **Ask whether it is needed.** A notice in the account may be enough.
2. **Write the text** as plain text, never as HTML. A heading, one or two short paragraphs, the facts as "Label: value", then the button.
3. **Register it** in `platform/mail/texts/mail-registry.ts`, with an id and a family. The family decides the colour of the small label: an order, a refund, the account and so on.
4. **Send it from a listener** in `notifications`, not in the request of the buyer.
5. **Add it to the test** `apps/api/test/email-standard.spec.ts`.
6. **Look at it** in Mailpit, on a phone width too.
7. **Let the owner read it** when a buyer gets it. The UI designer looks at the form, and the security tester when it has a link with a secret in it.

## Rules

- Send only through `MAIL_TRANSPORT`. No module talks to a mail service.
- No personal data, no code, no amount and no reason in the subject. It shows on a locked phone.
- The name is written "Mondapac".
- Emails to sellers and admins are in English. Buyers get their own language when the text is translated.
- A marketing email goes only to people who said yes, and everyone has a way to stop it. The program checks this at the moment of sending.
- An event can come twice. The buyer must get one email.

## What an admin can change

Some texts can be edited in the admin panel, under **Settings › Emails**. The version in code is the first one, and an admin can always go back to it.

## If something goes wrong

| You see | Look at |
| --- | --- |
| No email in Mailpit | The worker does not run, or the event has not been delivered yet |
| The test names your file | It builds HTML or uses a mail service directly |
| A link is plain text, not a button | Its address is not one of the Market's own |
| `mail.recipient-blocked` in the log | This address refused an earlier email, so we do not write to it again |
