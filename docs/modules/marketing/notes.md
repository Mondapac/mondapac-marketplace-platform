# marketing: campaigns and the occasion calendar

Speed mode (CLAUDE.md): no G1/G2 document. Source: section 6 and phase 4 of the owner's marketing
plan (in the Project, outside the repo); the owner said «ساخت» on 24 Dec 2026. This note covers PR
4.1 and the site content of a campaign (4.2). The links and partner codes (4.3), results (4.4) and messages (phase 5) come
later.

## What a campaign is

One name, one time, one goal and one budget over some of the platform's promotions. Linking a
promotion does not start, stop, price or change it: promotions keep their own dates, budgets and
rules; the one exception is the budget check below, which pauses them. Buyers and sellers see nothing
of a campaign itself; with `marketing.campaignDisplay` on, it decides when its site content shows.

- **Kind**: PLATFORM, CO_FUNDED (shared with sellers) or LOCAL (1 to 50 delivery zones). A seasonal
  campaign is one of these made from an occasion template. A seller's own campaign is not built.
- **Delivery zones** are codes of the Market's service areas (ADR-0060), read in the same unit. One
  the Market does not have, or that is archived, is refused at its field (`zones.<n>`, `not-found`)
  on create, for a zone an edit adds, and for every zone when the campaign is planned. An edit may
  keep a zone that was archived since, so a wrong zone never blocks another correction. A failed
  read of the areas writes nothing.
- **Goal**: NEW_BUYERS, REPEAT_ORDERS, BIGGER_BASKET, NEW_SELLERS, CATEGORY_SALES. It only says what
  the campaign is for; the results of PR 4.4 will measure it.
- **State**: the row holds DRAFT or PLANNED. Scheduled, running and ended follow from the dates
  (`campaignStateOf`; the same rule in the repository's `stateWhere`).
- **Changes** name the version they were decided on (`marketing.changed`, 409). The kind is fixed
  once planned, the start once started; an ended campaign is not edited (make a new one from it).
  A running campaign can be ended now; its offers go on by their own terms. Only a draft is deleted.
- **Budget**: minor units in the Market's currency, or null for "no total limit". Planning a budget
  above Market config `marketing.budgetStepUpMinor`, or none, and raising one above it later, spend a
  fresh two-step code (`marketing.campaign-budget.approve`) in the same unit. What happens when
  it is used up is below.
- **Offers**: at most 50, only promotions the platform owns, each in one campaign at most (the
  primary key of `campaign_promotions`). They are read through `PROMOTIONS_CAMPAIGN_FACADE` as the
  caller, so the caller needs `promotions.promotion.manage`; without it, or with promotions off, the
  campaign is shown and `offers.state` says why its offers are not.
- **Not ready**: `domain/readiness.ts` says per offer why (waiting for approval, paused, ended, its
  dates do not cover the campaign, test mode, no seller joined). It never blocks planning.

## Site content (PR 4.2, part 1)

A campaign holds up to 50 landing pages, popups, slides and showcases (`campaign_contents`; a slide
by its own id, with its slider beside it). Unlike a promotion, the same piece may be in several
campaigns: a yearly page is used again.

- **Linking changes nothing** about the content: its own editor keeps its words, dates, approval and
  place. `PUT /:id/content` replaces the set, needs `marketing.campaign.manage`, names the version
  seen and is audited with ids only (`marketing.campaign.content-changed`). An ended campaign takes
  nothing new; what it holds can be taken out.
- **Read as the caller** through `STOREFRONT_CAMPAIGN_FACADE`, outside marketing's unit. Each kind
  needs its own storefront read key: without it (or in an outage) the rows of that kind say why and
  the rest is shown. Adding a piece needs its key; taking one out does not.
- **Not ready** (`domain/content.ts`) says per piece why: not published, waiting for approval,
  paused, ended, archived, gone, its dates do not cover the campaign, no published page shows it (a
  slider or showcase), or a popup of a LOCAL campaign that also shows outside the campaign's zones.
  It never blocks planning.
- **Only popups can be limited to delivery zones.** Pages, slides and showcases of a LOCAL campaign
  show everywhere, and the campaign's page says so.

## Content by the campaign's dates (PR 4.2, part 2)

Owner, 24 Dec 2026: linked popups, slides and showcases show by the campaign's dates. Market config
`marketing.campaignDisplay` turns it on; it is **off** in every Market, and off reads nothing.

- **A campaign only takes away.** The piece still needs its own approval, switch and dates. Held by one
  or more PLANNED campaigns, it shows while at least one of them runs. Held by none, or only by
  drafts, it is not touched. A landing page never waits for a campaign.
- **After the end it stays hidden** until it is in a campaign that runs, or is taken out: the page of
  an ended campaign has "Take all content out…". Back to draft lets it show by its own dates at once.
- **How**: storefront owns the port `CAMPAIGN_DISPLAY`; marketing registers itself and answers only
  the times of planned campaigns, by ids storefront already holds (`marketing.view-content-times`,
  rule `anonymous`, and its `-system` twin). Storefront compares them with the clock on every
  request, so a start or an end acts at once; a changed campaign acts within 20
  seconds, plus the minute a browser may keep a popup answer.
- **Where**: the public popup, the slides of a page, live showcases, and what engagement counts. The
  admin's previews and the showcase health job ignore it: they look at content before it shows.
- **A failed read hides** every popup, slide and showcase of that answer, which is then not cached.

## The budget check

`marketing.check-campaign-budgets` (rule `system`) runs every 5 minutes per Market and looks at each
started campaign, until a day after its end.

- **What counts** is what the platform pays through each offer from the first check after the
  campaign starts (or after the offer is added) to the last one before it ends. That is up to 5
  minutes at each side, and longer when the worker does not run at that time. After the end the
  offers go on by themselves: only a refund still counts, for a day, and no notice is sent. A refund
  can then stay hidden behind new spend of the same offer, so the number may not go down. Money the
  offer spent before is not the campaign's, a seller's part of a shared discount never is, and a
  refund counts down. What an offer had spent stays counted when it is taken out of the campaign (as
  last read).
- **At 80%** the admins who hold `marketing.campaign.view` get a bell notice
  (`marketing.campaign-budget-alert.v1` to `admin.campaign-budget-alert`); **at the whole budget**
  one more, and the campaign's live offers are paused through promotions' campaign facade, as paused
  by an admin (`promotions.promotion.stopped-for-budget`). Only the platform's own offers can be in a
  campaign, so no seller's own discount is ever stopped.
- **To go on**, an admin raises the budget (with a two-step code above the Market's amount) and then
  starts the offers again. Offers started without a higher budget are paused at the next check.
- The check can be 5 minutes behind, so a campaign can pass its budget by what is spent in that
  time. An offer's own budget has no such gap: checkout enforces it.
- The reading is written over the campaign as it was read and does not raise its version, so it
  neither overwrites an admin's change nor refuses an open form.

## Occasions

The templates (name, when it usually falls in words, categories, weeks to prepare, suggested text)
are Market config `marketing.occasions`. The system never works out a date: an admin confirms the
first and last day of each year (`marketing.occasion_dates`), and until then the calendar lists the
occasion without dates. An occasion belongs to the year it starts in. Days are calendar days of the
Market's zone.

## Access

`marketing.campaign.view` and `marketing.campaign.manage`, both platform and protected: a campaign
shows platform budgets, so Support and Viewer do not get them. Every use case refuses an acting-as
session. No AI use, and no AI tool may be added that creates or plans a campaign (ADR-0019 R2, R4).

## Routes (`marketing/admin`)

`campaign-list` (super list; `/counts`, `/export`; saved filters under `admin.marketing.campaigns`),
`campaigns` (POST; GET, PATCH, DELETE `?expectedVersion=`; `/form-options`, `/:id/schedule`,
`/:id/unschedule`, `/:id/end`, `/:id/promotions`, `/:id/content`), `calendar?from&to` (at most 400 days and 200 campaigns) and
`occasions/:key/:year` (PUT). All are `no-store`; logs hold codes only.

## Admin panel (`apps/admin/src/marketing`)

- **Campaigns** (`/campaigns`, Marketing group) is a super list with a tab per state; the only bulk
  action is the file. A viewer opens campaigns and gets no command. Edit, Schedule, Back to draft,
  End now and Delete show only in the states that allow them, and each sends the version seen.
- **A campaign** (`/campaigns/:id`) shows its promotions with what is not ready and why, the budget,
  the goal and the time. Promotions are chosen in a dialog that searches the platform's own ones and
  saves them as a set. The site content is a card and a dialog of its own (`campaign-content-*`):
  a kind the admin may not read is not offered and stays as it is. The parts of 4.3 and phase 5 go
  on this page.
- **The form** (`/campaigns/new`, `/campaigns/:id/edit`) always saves a new campaign as a draft.
  `?from=` copies the plan without its time and promotions. `?occasion=&year=` takes the confirmed
  days of the occasion and leaves the times empty while no admin confirmed them. Times are on the
  Market's clock.
- **The calendar** (`/campaigns/calendar?year=`) draws one year of campaigns and occasions as bars
  that are hidden from screen readers: each row has its dates in words. The dates of an occasion are
  confirmed here.
- The bell notice about a budget opens the campaign. Screenshots: `apps/admin/test/campaigns-shots`.

## Later

- FE-20261224-marketing-occasion-twice-a-year: a moving occasion can start twice in one year.
- FE-20261224-marketing-slide-offer-state: a slide that follows an offer is judged without the offer.
- FE-20261224-marketing-campaign-dates-in-editors: the popup, slider and showcase editors do not say
  yet that a campaign decides, and the page of an ended campaign still shows Live beside content that
  buyers no longer see. Do it before `marketing.campaignDisplay` is switched on.
- When the campaigns' times cannot be read (only with the switch on), every popup, slide and showcase
  of that answer is hidden, also those in no campaign and the fallback slide, so the top of the home
  page is empty until the next read. Before the switch goes on, connect an alert to the log line
  `storefront.campaign-display.unavailable`.
- The "running campaigns" line of the Analytics marketing cards comes with the cards themselves.
