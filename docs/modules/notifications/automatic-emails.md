# Notifications: automatic emails to customers (marketing plan PR 5.4)

Three marketing mails that go out by themselves. john approved their texts on 25 Dec 2026.

| Message         | Who and when                                                                                                                                                                                          | Once for       |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `welcome`       | from 1 hour after a customer first agrees to marketing email, before their first order. Names the first-order discount when an order of this customer would get it, by the rule of the Rewards page | the customer   |
| `coupon-ending` | a coupon or added code in the account can be used and ends in 12 to 72 hours (each can be set). One mail for all of them, with the first end                                                                            | the first end  |
| `win-back`      | from 60 days after the last paid order, for a week. No discount in it for now                                                                                                                                    | the last order |

All three need the customer's consent to `offers` and leave through `sendMarketingMail`: consent asked
again at the send, the most marketing messages, quiet hours, an identified sender, the unsubscribe link
(marketing-mail-limits.md). What cannot be told (orders not known, a discount that cannot be read) is no
mail, or a mail without the promise.

## Two switches, both off

- Market config `notifications.automaticMails`: `mode` (`off` for AU, `test` only for `testAccountIds`,
  `live`), the two pages the mails link to and `holdOutBps`. Without the section there is no mail.
- A switch for each message, in `notifications.automatic_mail_switches`; no row is off.

## When each one goes out

An admin sets the times (john, 26 Dec 2026). `notifications.automatic_mail_times` keeps one insert-only
row per change; the highest version of a Market and message is in force, no row is the time in the
table above (`DEFAULT_AUTOMATIC_MAIL_TIMES`).

| Message         | Set by an admin                                     | Stays in code                 |
| --------------- | --------------------------------------------------- | ----------------------------- |
| `welcome`       | start, 1 to 72 hours after the agreement            | due for 71 hours              |
| `coupon-ending` | earliest and latest, 6 to 168 hours before the end  | the two at least 24 h apart   |
| `win-back`      | start, 30 to 180 whole days after the last order    | due for 7 days                |

The three-day gap, the weekly limit, the consent, the hold-out and the 30 kept days stay in code too.

**No crowd and no second mail.** A changed start counts only for customers whose moment is still to
come by the old and by the new time. The server keeps that as `not_before` with the change
(`notBeforeOf`): an agreement, last order or coupon end before it is passed over. It never moves back,
so going back to the old time does not bring anybody back either. The price: customers between the old
and the new time, and those who are due but not mailed yet (night, a full week), get no mail of this
kind once. When only the latest hour of the coupon mail moves closer to the end, `not_before` is the end
of the old range, so coupons that were too close already stay without a mail. A page with the number of people of a change was left out
for that reason: a change mails nobody of the past, so there is no crowd to count.

The job reads the times with the switches, at the start of a run and again before each send. Times that
cannot be read, or that no admin could have set, end the run with nothing sent.

## For admins

Marketing › Automatic emails (`/automatic-emails` in the admin panel): each message with its switch, who
changed it last and what became of its mails in the last 30 days. Numbers only, never an account.

- `GET notifications/admin/automatic-emails`, key `notifications.automatic-mail.view`.
- `PUT notifications/admin/automatic-emails/<message>` with `isOn` and `expectedVersion`, key
  `notifications.automatic-mail.manage`. Both keys are protected. On spends the two-step code
  `notifications.automatic-mail.switch-on`, bound to `<message>:<version>`; off needs none. A change is
  audited (`notifications.automatic-mail.switched`) in the same unit.
- `PUT notifications/admin/automatic-emails/<message>/times` with `startHours`, `stopHours` (null but
  for `coupon-ending`), `reason` and `expectedVersion`; the same `manage` key. Spends the code
  `notifications.automatic-mail.change-times`, bound to `<message>:<start>:<stop or ->:<version>`, on or
  off alike. Audited (`notifications.automatic-mail.times-changed`) with the hours before and after; the
  reason is only in the table.
- The switches can be set while the Market's `mode` is `off`; nothing is sent then. So look at them
  before `mode` becomes `live`.

## The job

`notifications.automatic-mails`, every 15 minutes (`SendAutomaticMails`; one customer:
`application/automatic-mail-flow.ts`).

1. Pages the customers a message may be due for, from legal, promotions or customers, and drops those
   whose kept rows block it.
2. For each: consent, the moment, the hold of all marketing mail, the hold-out.
3. Takes the row in one serializable unit: at most one mail of a message in three days, whatever the
   occasion, also with two runs at once.
4. Looks at the switch and the moment again, then sends. A moment that is gone leaves no row.

| State                      | Meaning                                                                                                       | Tried again            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `sent`                     | the transport took it                                                                                         | no                     |
| `held-out`                 | in the 5 percent left out of this message, to compare with later; each message leaves out others; `live` only | no                     |
| `weekly-limit`             | the customer's week was full                                                                                  | a day later, while due |
| `no-consent`, `no-address` | changed between the check and the send                                                                        | no                     |
| `failed`                   | the provider refused it                                                                                       | no                     |
| `taken`                    | the send gave no answer: it may have left                                                                     | no                     |

A send that surely did not leave (provider down or not set up) and a hold of all marketing mail delete
the row: the moment stays due. The run ends at the first hold, send without an answer or failed read,
and after five refusals in a row. Each message has 80 seconds a run; the next run goes on after the
customer where it stopped (kept in memory).

## Data

`notifications.automatic_mails`: key `(market_id, message, account_id, occasion)`, `state`, `taken_at`. Ids,
codes and instants only: no address, no text. The job deletes rows after 30 days, in every mode.
Migrations `20261225182100_notifications_automatic_mails` and
`20261225189300_payment_window_and_automatic_mail_times`. The log holds counts and codes only.

## Known limits

- A second coupon that ends in the three days after a mail may get none.
- **Rollback after a change of the times**: switch the mails off first. Older code does not know
  `not_before`, so a win-back sent at an earlier time could go out again at 60 days.
- Going back from a wrong start does not bring back the customers it passed over (see above).
- A customer who asked for their account to be deleted gets no win-back, but may get the other two until
  the deletion runs: `FE-20261225-marketing-mail-pending-deletion`.
- A closed account's rows leave by retention, not at once: `FE-20261225-automatic-mail-erasure`.

## Before it goes live

- This version on every API and worker node; then `mode: test` with staff accounts, all three mails.
- The points in docs/modules/legal/notes.md ("Before the first real send") and Business details.
- No email to a customer who asked for deletion (`FE-20261225-marketing-mail-pending-deletion`).
- Decide how the held-out customers are compared: rows are deleted after 30 days
  (`FE-20261225-automatic-mail-hold-out-report`).
- Deploy the API before the admin panel; roll the panel back first.
- Rollback: `mode: off`, the code, then the migration.
