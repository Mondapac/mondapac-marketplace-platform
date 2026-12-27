# Notifications: email through Amazon SES (Connections PR 9)

`platform/mail` sends; this module knows which addresses bounced or complained. Set-up in AWS, keys and
what to do when something is wrong: [the runbook](../../security/runbooks/amazon-ses.md).

- **Off by default.** The switch `mail-sending-ses` of a Market (settings, two-step code) goes on only when the
  server is set up and the last test of the saved key worked. API and worker follow it within 15 seconds.
- **No way back by itself.** While it is on, a mail that cannot go through Amazon SES fails. It never takes the old way,
  so a removed key really stops the mail. Off always works. A server that is set up for Amazon SES and could not read
  the switch yet sends nothing (`mail.switch-not-read`) and the mail is tried again.
- **One request a mail**, no retry, 4 seconds. An answer that does not come is `mail.transport-timeout`: the mail
  may have been accepted, so marketing is never sent again; a job that sends an account mail may try once more.

## Who gets no mail

| What Amazon told us | What stops | How long |
| --- | --- | --- |
| A permanent bounce | Every mail | 180 days |
| The same, for codes and links somebody waits for, invitations, warnings about an account and mail to our own people | Those | 24 hours |
| A complaint (marked as spam) | Marketing, cart reminders, review requests | Until an admin releases it |

- A temporary bounce and "not spam" change nothing.
- Marketing and a test answer `mail.recipient-blocked`. Every other mail is left out quietly and logged, so that no
  public page tells which addresses are blocked, and no job tries again.
- When the table cannot be read within half a second, marketing waits and every other mail goes out.
- An event older than the last release of the address changes nothing.

## The webhook

`POST /notifications/mail-events/ses/:market` takes what Amazon SNS sends. No session; the caller is proven by the
signature (version 2, SHA-256) over the exact bytes, with a certificate read only from the SNS host of our region and
checked. Only our topic, account, configuration set and Market count. The address is the one our own mail went to; what a
receiving mail server wrote is never read. Answers: 200 for every genuine message, 403 for one that is not, 503 when it
could not be checked or stored (Amazon tries again). It shares the default limit of one origin.

## Data

`notifications.mail_blocks`: one row per Market, address and reason. **The address is not kept**, only a keyed one-way mark
(HMAC-SHA-256 of Market and address) and the key's version, the instant, and who released it when. The application may change
the instants and the releasing account only. The daily job `notifications.purge-mail-blocks` deletes a bounce 180
days after the last one, a released row 180 days after the release, and a complaint that nobody released after 730 days. The 730 days are
ours: the legal text of the Privacy page has to name them before the switch goes on. Migration
`20261225192900_notifications_mail_blocks`.

An erased account does not take its mark away: it is what keeps us from mailing an address that asked us not to.

## The page

Settings > Integrations > Email sending. The switch and the test need `settings.connections.manage`, looking up and releasing
an address `notifications.mail-block.manage` (protected). Limits an hour: 5 tests for one admin and 10 for the Market;
the look-ups and releases have their own. The audit trail says that somebody looked or released, never which address.

A notice in the bell (`admin.mail-delivery-problem`, once an hour for each problem): an email to a colleague bounced, Amazon's own
list stopped a mail, or our endpoint was unsubscribed. No mail about it: mail is what is broken.

## Release

Migration, every API and worker node, then the panel. Nothing changes for the mail of today. Before the switch goes on: every
step of the runbook, and the Privacy page.
