# The reminders that unused points end

Marketing PR 6.7: points end when the buyer bought nothing for the months of the program
([loyalty notes](../loyalty/notes.md), "The end of unused points"). The buyer is reminded twice.

## Who gets it, and when

The job `notifications.points-end-reminders` (every 15 minutes, `SendPointsEndReminders`):

1. pages the buyers whose points end soon (`LOYALTY_ENDING_FACADE.endingSoon`); null while nothing ends;
2. picks the reminder of today: the first from 30 days before the last day, the second from 7 days before;
3. asks loyalty about the buyer again (`endingOf`), so one who bought or used the points is not told;
4. takes one attempt in `notifications.points_end_reminders`, sends, and closes the row.

- An account notice, not marketing: no consent, no quiet hours, no weekly limit, no unsubscribe link.
- One row per buyer, end and reminder: an end that moves is announced again.
- A mail that did not leave is tried again 1, 2, 4, 8 and 16 hours later, then every day. A buyer whom the
  first reminder did not reach in its weeks gets only the second. Five refusals in a row end the run and report
  it failed.
- A crash between the send and closing the row can send one mail a second time.
- One run makes 2,000 attempts or takes 4 minutes at most; the next goes on.
- The table holds ids, counts and instants, for 90 days after the end. Logs carry counts only.

## The text

`notifications.points-ending` in `platform/mail/texts/parts/points-mails.ts`, the same for both reminders. The
sentences with the conditions are locked. `points`, `months` and their `-one` forms are phrases. When a text is missing in the
buyer's language, the whole mail is English.

The owner approved the text on 26 December 2026, before its second paragraph was made stricter ("place and pay
for", "if you have enough points"). **They still have to confirm that paragraph** before `loyalty.enabled`.

## Deploy

Migration `loyalty_points_end`, then API and worker together.
