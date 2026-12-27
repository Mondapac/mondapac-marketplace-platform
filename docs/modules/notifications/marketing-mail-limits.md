# Notifications: the limits of every marketing mail (marketing plan PR 5.3, part A)

`sendMarketingMail` (application/marketing-mail-flow.ts) is the one way a marketing mail leaves:
cart reminders and review requests today, campaign emails next. Besides the consent of the mail's
kind, the contact address and the unsubscribe link it keeps three limits
(application/marketing-mail-limits-flow.ts). Order, account and security mails are not marketing and
are not limited.

The numbers are the law and tax rule `marketing-mail` (ADR-0076; Settings > Rules in the admin panel), read
through the port `MARKETING_MAIL_RULES` before each send. A Market starts with two messages in seven days and
the quiet hours of its Market file. While the rule cannot be read, no marketing message leaves.

- **The most messages.** One customer gets at most `maxMessages` marketing messages (1 or 2) in any
  `perDays` days (1 to 30), all kinds together (`domain/marketing-mail-limits.ts`). The last two instants are kept in
  `notifications.marketing_mail_slots`, one row per customer and Market. A mail takes its slot
  after every other check and right before the send, by a compare-and-set on `version`, so two jobs
  that mail one customer at once never send one too many. The slot is given back when the mail surely did
  not leave (transport unconfigured, unreachable or refused) and stays taken after a timeout or an
  unknown error. A full window answers `weekly-limit`.
- **Quiet hours.** None leaves between `quietFrom` and `quietUntil`, in the Market's time zone (AU starts
  with 20:00 to 09:00). A Market without `notifications.marketingMail` and without a change of the rule sends none. The
  customer's own zone is not known to this module; at launch (Greater Brisbane) it is the same.
- **An identified sender** (Spam Act s17). Settings › General › Business details must hold the legal
  name, the business number and the whole postal address, and `mailLayout.businessNumber` must be
  set. The configured `mailLayout.companyLine` is free text that cannot be checked in parts, so it
  does not count. `platform/mail` decides this once for the check (`MAIL_SENDER_IDENTITY`) and for the
  footer, from the same read (kept a minute), and its transport refuses a marketing mail without
  it, whoever sends it.

Phone notifications of campaigns (PR 5.5, [customer-push.md](customer-push.md)) keep the same quiet hours
and take the same slots: the limit counts messages, whatever carries them.

The two jobs ask `marketingMailHold` at the start and before they take each stage, so a stage held
back is not used up (at most the one under way when a hold begins). Their log line names what held the mail (`held`).

What the limits cost, accepted in the spec review of 25 Dec 2026:

- (With the starting values.) A cart changed between about 16:00 and 21:00 has the whole window of its first reminder (4 to 12
  hours) inside quiet hours: it gets only the second one, the next day.
- A stage refused by `weekly-limit` was taken and is not tried again.

## Data

`notifications.marketing_mail_slots`: key `(market_id, account_id)`; `previous_at` (null while one
mail is kept, never after `latest_at`), `latest_at`, `version`. Index `(market_id, latest_at)` for the
purge. The application may SELECT, INSERT, DELETE and UPDATE only the instants and the version. The
daily job `notifications.purge-marketing-mail-slots` deletes rows 30 days after the last mail. Instants
and a pseudonymous account id only. Migration `20261225177000_notifications_marketing_mail_slots`.

## Deploy

- This version on every API and worker node before any marketing mail goes `live`: an older worker
  does not count the mails it sends.
- The adapter of the real mail provider answers `mail.transport-timeout` whenever the mail may have
  been accepted (see `MailSendFailure`); the local catcher does not make that difference.
- Before the first real send: fill in Business details, and the other open points in
  docs/modules/legal/notes.md.
- Rollback: switch marketing mail off, roll the code back, then the migration. Dropping the table
  forgets the window, so wait `perDays` days before switching the mail on again.
