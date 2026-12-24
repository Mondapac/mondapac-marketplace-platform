# marketing: campaigns and the occasion calendar

Speed mode (CLAUDE.md): no G1/G2 document. Source: section 6 and phase 4 of the owner's marketing
plan (in the Project, outside the repo); the owner said «ساخت» on 24 Dec 2026. This note covers PR
4.1. Display on the site (4.2), the campaign page (4.3), results (4.4) and messages (phase 5) come
later.

## What a campaign is

One name, one time, one goal and one budget over some of the platform's promotions. Linking a
promotion does not start, stop, price or change it: promotions keep their own dates, budgets and
rules. Nothing here is shown to a buyer or a seller, so there is no Market switch yet; it comes with
the first part that is (4.2).

- **Kind**: PLATFORM, CO_FUNDED (shared with sellers) or LOCAL (1 to 50 delivery zones). A seasonal
  campaign is one of these made from an occasion template. A seller's own campaign is not built.
- **Goal**: NEW_BUYERS, REPEAT_ORDERS, BIGGER_BASKET, NEW_SELLERS, CATEGORY_SALES. It only says what
  the campaign is for; the results of PR 4.4 will measure it.
- **State**: the row holds DRAFT or PLANNED. Scheduled, running and ended follow from the dates
  (`campaignStateOf`; the same rule in the repository's `stateWhere`).
- **Changes** name the version they were decided on (`marketing.changed`, 409). The kind is fixed
  once planned, the start once started; an ended campaign is not edited (make a new one from it).
  Only a draft is deleted.
- **Budget**: minor units in the Market's currency, or null for "no total limit". Planning a budget
  above Market config `marketing.budgetStepUpMinor`, or none, and raising one above it later, spend a
  fresh two-step code (`marketing.campaign-budget.approve`) in the same unit. Stopping the offers
  when the budget is used, and the notice at 80%, are the next part of PR 4.1; until it is in, the
  budget is a plan only.
- **Offers**: at most 50, only promotions the platform owns, each in one campaign at most (the
  primary key of `campaign_promotions`). They are read through `PROMOTIONS_CAMPAIGN_FACADE` as the
  caller, so the caller needs `promotions.promotion.manage`; without it, or with promotions off, the
  campaign is shown and `offers.state` says why its offers are not.
- **Not ready**: `domain/readiness.ts` says per offer why (waiting for approval, paused, ended, its
  dates do not cover the campaign, test mode, no seller joined). It never blocks planning.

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
`/:id/unschedule`, `/:id/promotions`), `calendar?from&to` (at most 400 days and 200 campaigns) and
`occasions/:key/:year` (PUT). All are `no-store`; logs hold codes only.

## Later

- FE-20261224-marketing-occasion-twice-a-year: a moving occasion can start twice in one year.
- The "running campaigns" line of the Analytics marketing cards comes with the cards themselves.
