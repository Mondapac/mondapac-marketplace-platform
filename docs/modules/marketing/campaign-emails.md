# Marketing: the emails of a campaign (marketing plan PR 5.3, 25 Dec 2026)

An admin writes an email inside a planned campaign, looks at it in their own inbox, and schedules it.
A job mails the customers who agreed to that kind of email, each at most once. Off for Australia:
Market config `marketing.campaignEmails.mode` is `off`, so drafts can be written and nothing is sent.

## Who gets it

- Customers who agree **now** to the email's kind, `offers` or `news` (`legal`), narrowed by one
  customer group if the email has one (`customers`). The consent is asked again for each customer
  right before their mail.
- Every mail goes through `sendMarketingMail`: the most marketing messages of the rule in force, none in
  quiet hours, only from a named sender (docs/modules/notifications/marketing-mail-limits.md).
- `holdOutBps` of them (AU 5 %) get nothing, chosen by a hash of the email and the account, so the
  same customers in every run. They are there to compare with later.
- `test` mode counts and mails only `testAccountIds`, and holds nobody out.

## The text

Subject, heading, one to four paragraphs and the words of one button, per language; the Market's
default language is required. Plain text: no address of any kind, no control or direction characters.
The button opens one link of the campaign, `linkOrigin/go/<slug>`; the address is built by code. The
composed mail is read back with the mail layout, and a text that would come out as something else
(a paragraph "Price: 5 dollars" becomes a table row) is refused with its line, also when only two lines
together become something else, such as a sign-in code. A customer whose
language the email is not written in gets the default one.

## A phone notification (PR 5.5)

The same record with `channel: push`, chosen when it is written and never changed. Everything on this
page holds for it, but:

- **Mode** `campaignEmails.pushMode`, apart from `mode`; off for AU, and off when absent. The other
  settings are shared, and so is the limit for one person: emails and notifications count together.
- **Texts** per language: a title of at most 50 characters and a text of at most 120, one line each.
  The same rules on addresses and hidden characters. A tap opens the campaign's link.
- **Who gets it**: who agreed to notifications (legal's channel `push`, never the email consent) and
  has a device turned on. The count may hold a few whose device was signed out: they end as
  `noAddress`.
- **The sample** is an email with the texts and the page.
- **Sent** by notifications through `CAMPAIGN_PUSH_REGISTRY`; rules in
  [customer-push.md](../notifications/customer-push.md). `sender-unconfigured` means that this server
  has no Web Push key or the legal topic `push-marketing` (Adviser answers) is closed.

`pushMode` stays `off` until **every** API and worker node runs this version: an older one takes a
notification for an email. Then `test`, and before `live` the switch on the buyer site and a try with real phones of staff
accounts: Android, iPhone from the Home Screen, a computer. Migration: `_marketing_campaign_email_channel`; its rollback deletes the notifications and who got them.

## States

`DRAFT` → `SCHEDULED` → `SENDING` → `SENT`, or `STOPPED`; `AWAITING_APPROVAL` is a stop on the way.

- **Before it is scheduled** it needs: mode not `off`, a named sender, a planned campaign that has not
  ended, an active link, a count of this content not older than 24 hours with at least one customer,
  and a sample of this content with this page. `blockers` names what is missing. A change of the
  content needs both again. The time is in the future, before the campaign ends and outside quiet hours.
- **A two-step code** (`marketing.campaign-email.send`) for scheduling and approving, bound to
  `<email id>:<version>`: a code never opens another email or a text that changed.
- **A second person** when the email, with the campaign emails of the seven days around it that
  nobody approved, goes to more than `approvalAbove` customers (AU 1,000). Each of them counts with all it may still
  reach (`audienceLimit`), also while it waits half sent, and with those it reached once it has ended, so an
  audience cannot be cut into small emails. Not who wrote it last and
  not who scheduled it; a CHECK holds the same rule. The start asks again, because two emails
  scheduled at the same moment do not see each other.
- **The audience may grow** by a tenth, or 50, but never past `approvalAbove` without an approval. More
  than that: it waits for a second person with the new number.
- **Members of a group added or taken out by hand** do not stop an email, also after the approval: the
  consent, the limit and the number hold, not the list of names.
- **A change under it** (the campaign, the link's page, the group's conditions, or `test` for `live`) gives it back as a draft,
  or stops it when mails have already left. `halt` says why.
- It ends unsent three days after its time, or with the campaign (`time-over`).
- **Stop** works from the moment it is scheduled; the next customer gets nothing.

## At most once

The job `marketing.send-campaign-emails` runs every minute (90 seconds over all Markets). For each
customer it writes the row `(market, email, account)` first, in its own unit that also checks the
email is still `SENDING`, and then sends. The primary key lets one of two runs take a customer.
A run that hangs longer than its lock while another goes on can leave one customer out; never twice.

| What happened                                         | Row                         | Later                                              |
| ----------------------------------------------------- | --------------------------- | -------------------------------------------------- |
| Sent                                                  | `SENT`                      |                                                    |
| Not connected, not configured, quiet hours, no sender | deleted                     | the next run tries again                           |
| Refused by the mail service                           | `FAILED`                    | not tried again; five in a row pause it 30 minutes |
| A timeout, an unknown error or a crash                | `TAKEN`, shown as uncertain | never tried again; the send waits 5 minutes        |
| Two this week, no consent, no address                 | its own state               | not tried again                                    |

A `SENDING` email that makes no progress for 30 minutes writes `marketing.campaign-email.stalled` at
error level: connect an alert to it, to `marketing.campaign-email.refused` and to
`marketing.campaign-email.send-uncertain`.

## Data

- `marketing.campaign_emails`: at most 20 per campaign. The application may not move an email to
  another campaign nor change its creator.
- `marketing.campaign_email_recipients`: account id, state and time; no address and no text. Deleted 90
  days after the email ended; the numbers stay in `results`.
- Audit: created, edited, deleted, sample, scheduled, approved, unscheduled, stopped, and `moved` for
  what the job did. Never the text. Logs hold codes and the email's id only.
- Migrations `20261225177100_marketing_campaign_emails` and
  `20261225177110_platform_rate_limit_campaign_email_sample_validate`.

## Routes (`marketing/admin`)

`campaigns/:id/emails` (GET, POST), `campaign-emails/:id` (PATCH, DELETE `?expectedVersion=`),
`campaign-emails/:id/count` (202, the job counts), `/sample` (10 an hour per admin, to their own
confirmed address), `/schedule`, `/unschedule`, `/approve`, `/stop`. Keys: `marketing.campaign.view`
and `marketing.campaign.manage`.

## The admin panel

The card **Emails** on the page of a campaign (`apps/admin/src/marketing/campaign-emails.tsx`): a row
per email with what it still needs, who it goes to and its numbers. The form takes each line of the
text as a paragraph and leaves out a language nothing is written in. While a job counts or sends, the
card reads again every 20 seconds. The second person reads the whole email in the dialog that approves
it. Shots: `apps/admin/test/campaigns-shots` (views `email-*`).

Phone notifications share the card, the table and the dialogs. While `pushMode` is `off` the card is
about emails only; otherwise it is called **Emails and phone notifications**, has a second button
**Write notification…**, and each channel says its own mode. A notification has a title (at most 50
characters) and one line of text; its words are under `campaigns.emails.push` in the messages and
replace the email ones (`use-message-words.ts`). The panel reads `pushMode` and `channel`, so the API
goes out before the panel. Shots: views `push*`.

## The border with notifications

`notifications` imports marketing (campaign facts), so marketing cannot import it. marketing publishes
`CAMPAIGN_MAIL_REGISTRY` and notifications registers its sender at start. Without a sender nothing is
ready and nothing leaves.

No AI use, and no AI tool may write, schedule or approve a campaign email (ADR-0019 R2, R4).

## Before `mode` goes to `live`

1. The open points in docs/modules/legal/notes.md, among them the switch `notifications.emailKinds`.
2. Settings › General › Business details filled in: without them no marketing mail leaves.
3. Every API and worker node on this version; then `test` with staff accounts, on the real mail provider.
   Measure how long a run holds its place in the short job lane. An email counted in `test` is never
   sent in `live`: it is counted again.
4. The provider's adapter answers a timeout whenever a mail may have been accepted.
5. The link of the button is counted only when `marketing.campaignLinks` is on.

Rollback: `mode` to `off`, the panel, the code, then the migration (it drops who got an email).

## Later

`FE-20261225-campaign-email-customer-time-zone`, `FE-20261225-campaign-email-extra-sales`,
`FE-20261225-campaign-email-erasure`, `FE-20261225-campaign-email-claim-words`,
`FE-20261225-campaign-email-approver-notice`,
`FE-20261225-campaign-email-resumable-count`. Automatic emails are PR 5.4.
