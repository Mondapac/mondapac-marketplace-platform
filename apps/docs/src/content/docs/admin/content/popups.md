---
title: Popups
description: See which popups are live, approve a new one, and turn all popups off.
reviewed: 2026-12-30
sidebar:
  order: 5
covers:
  - admin:/content/popups
  - admin:/content/popups/settings
sources:
  - apps/admin/messages/en.json#content
  - apps/admin/src/content/popups/**
---

A popup is a window or a bar on the buyer site that tells one thing: an offer, a season, or a form to sign up. Every popup needs the approval of a second admin before buyers see it.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **CMS**, then **Popups**.
- <i class="i-users"></i> **Who can use it:** see [Who can do what](#who-can-do-what).

![The Popups list with the place, the offer, the dates and the views of each popup](../../../../assets/admin/rest/popups.webp)

## Read the list

| Status | Meaning |
| --- | --- |
| **Draft** | Nobody has sent it for approval |
| **Waiting for approval** | A second admin has to read it |
| **Scheduled** | Approved. It waits for its first day |
| **Live** | Buyers see it on the chosen pages |
| **Paused** | Somebody took it off for now |
| **Ended** | Its last day is over |
| **Archived** | It is never shown again |

The view **Needs attention** collects popups with a problem, such as an offer that has ended or a missing translation. **Calendar** shows the same popups on a month.

Only one popup shows on a visit. If several fit the same page, the one that stands higher under **Order** wins.

## Approve a popup

1. Open the view **Waiting for approval** and select **Review…**.
2. Read what is new since the approved version, the days, the pages and the picture. Use **Preview** to see it on the site.
3. Tick the box that you checked it, or both boxes when there are two, and select **Approve**. Buyers see it within a minute, inside its dates.

You cannot approve a draft that you saved or sent yourself.

## Pause, copy or archive

**Pause…** takes a popup off the site within a minute, and **Resume…** brings it back. **Duplicate…** makes a new draft that starts at the next midnight and runs for 7 days, or without an end date if the first one has none. **Archive…** cannot be undone.

## Settings for all popups

Open **Settings** at the top of the list.

- **Show popups on the buyer site** turns all of them off or on within a minute. They keep their status and dates.
- **Rest after any popup is closed** gives a buyer some quiet days after closing one.
- **Hold popups while the cart has items** keeps popups away from a buyer who is about to pay.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Look at popups | `storefront.popup.read` |
| Make and change drafts, send for approval, duplicate, archive | `storefront.popup.edit` |
| Pause a popup, turn all popups off | `storefront.popup.pause` |
| Approve or resume a popup, turn popups on, change the other settings | `storefront.popup.approve` |

## Example

A page of the site is slow on a busy Friday. Tom, who may pause, opens **Settings** and turns **Show popups on the buyer site** off. Within a minute no buyer sees a popup. On Saturday Omid, who may approve, turns them on again. Each popup goes on with its own dates.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Popups are off on the buyer site." | Somebody turned all of them off | Open the settings and ask why before you turn them on |
| "You saved or sent this draft yourself." | A second person must approve | Ask another admin |
| **Offer ended** | The popup is hidden because its offer is over | Link another offer, or archive the popup |
| **Not seen for 7 days** | Nobody saw it, often because another popup wins | Check its pages and its order |
