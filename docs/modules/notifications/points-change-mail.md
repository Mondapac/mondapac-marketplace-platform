# The mail about a change of the points program

Marketing plan R20 (PR 6.2, part 2): a change that takes something away from buyers starts at least 60
days after it is published, and buyers with points are told by email before it starts.

## Who gets it, and when

The job `notifications.points-change-notices` (every 15 minutes, `SendPointsChangeNotices`):

1. asks loyalty for the change that waits (`pendingNotice`); none: only the retention runs;
2. pages the open accounts with points, waiting or usable, 500 at a time, and leaves out who was told;
3. asks loyalty again before each mail whether the change still waits (`isPending`), so a cancelled change
   is announced to nobody else;
4. takes one attempt in `notifications.points_change_notices`, sends, and closes the row.

- It is an account notice, not marketing: no consent, no quiet hours, no weekly limit, no unsubscribe link.
- The job goes on until the change starts, so a buyer who gets the first points meanwhile is told too.
- A mail that did not leave, or a buyer without a usable address, is tried again 1, 2, 4, 8, 16, 24 and 24
  hours later, 8 times in all. One bad address does not stop the others; five refusals in a row end the
  run and report it failed.
- A crash between the send and closing the row can send one mail a second time. The other way round a buyer
  would not be told.
- One run makes 2,000 attempts or takes 4 minutes at most; the next goes on.
- The table holds ids, a count and instants, for a year. Logs carry counts only.

## The text

The owner approved the text on 25 December 2026. `points-change` in `domain/message-templates.ts` is the
frame and `POINTS_CHANGE_ROWS` the lines; `application/points-change-mail.ts` names every loss and nothing
that stays or gets better. The name of the points comes from the admin's setting. A common rate says
which plans it does not cover ("All buyers except Silver, Gold"). A plan that is retired is "Another
plan".

The lines are translated like the other buyer mails (`notifications.points-change.<line>` in the
translation manifest). When one is missing in the buyer's language, the whole mail is English.

## Settings

`notifications.pointsPage` is the page the mail links to. `loyalty.lossNoticeOn` needs it: a Market that
cannot tell buyers cannot publish a loss.

## Deploy

Migration `notifications_points_change_notices`, then API and worker together. An API that already allows a
loss beside an older worker would only delay the mails until the worker is new.

## Later

FE-20261225-points-change-cancelled-mail, FE-20261225-points-notice-late-alert.
