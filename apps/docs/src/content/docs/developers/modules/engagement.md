---
title: engagement
description: Followed stores, viewed products, and counts of what buyers see and click.
reviewed: 2026-12-30
covers:
  - module:engagement
sources:
  - apps/api/src/modules/engagement/domain/behaviour-event.ts
  - apps/api/src/modules/engagement/contracts/engagement.facade.ts
---

`engagement` notes what happens on the buyer site: a product was looked at, a search was made, a popup was closed. It feeds "Recently viewed", "For you" and the numbers of the page editor. No tool of another company is involved.

## Two kinds of notes

- <i class="i-user"></i> **Behaviour of one person.** Ids only: product, category, cart, and the text of a search. The buyer can switch it off in the account, and then nothing is written. It is deleted after a time, much sooner for guests.
- <i class="i-chart"></i> **Counts of a day.** How often a block, slide, showcase or popup was seen and clicked. These are only numbers. Nobody can tell who it was.

Besides these it keeps which stores a buyer **follows**.

## What talks to it

- The [buyer site](/api/reference/engagement/site/) sends notes in small packets. The [admin panel](/api/reference/engagement/admin/) reads the counts.
- `search` asks what a buyer viewed. `customers` hears that a store is followed.
- `reporting` asks for the funnel: seen, in the cart, bought.

## Work in the background

Six small jobs delete what is past its date, once a day.

## Example

A guest who agreed to it opens three teas. The site sends three notes with the guest's own random token. On the home page "Recently viewed" shows the three. The guest signs in and switches personalization off. The site stops sending notes for the account, and the shelf disappears.

## When you change it

- A note is an id, never a conclusion. We never write down a religion, a diet or an illness, also not in a name such as "halal buyer".
- A lost note is not an error. Sending one must never slow the page.
- A new kind of personal note needs an end date and a place in the deletion of an account.

## If something goes wrong

| You see | Look at |
| --- | --- |
| No numbers for a block | It must be on a published page. Counts are per day in UTC |
| "For you" is empty | Personalization is off, or there are too few notes |
