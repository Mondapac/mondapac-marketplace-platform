---
title: Showcases
description: Set up a row of products, brands or categories, choose when it shows, and put it on pages.
reviewed: 2026-12-31
sidebar:
  order: 3
covers:
  - admin:/content/showcases
  - admin:/content/showcases/[showcaseId]
sources:
  - apps/admin/messages/en.json#content
  - apps/admin/src/content/showcases/**
---

A showcase is a row or a grid of products, brands or categories, such as "Best sellers this week". You set it up once and place it on as many pages as you like.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **CMS**, then **Showcases**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `storefront.showcase.read`. To make and change drafts, it needs `storefront.showcase.edit`. Publishing, pausing and archiving are permissions of their own.

![A showcase in the editor: the part Products, where its products come from](../../../../assets/admin/rest/showcase.webp)

Buyers see a showcase only when three things are true: it is published, today is inside its dates, and a published page holds it.

## Make a showcase

1. Select **New showcase**. Enter a name for your team and choose **Products**, **Brands** or **Categories**. This choice cannot change later.
2. Under **Where the products come from**, choose a source: **Specials**, **Best sellers**, **New arrivals**, **Top rated**, **A category**, **A brand** or **Products I choose**. Some sources follow the product a buyer has open, or the buyer's own visits.
3. Leave **Title** empty to use the ready title of the source in the buyer's language. Or write your own.
4. Choose the order of the products, such as **Ending soonest**, and the smallest number of products to show. Then choose a source for the days with too few products. This is the fallback.
5. Choose the look: **Carousel**, **Grid**, **Ranked list** or **Deal band**, the colours and what each card shows.
6. Select **Preview**. It shows your changes before you save, on a desktop and on a phone.
7. Save, then select **Publish**.

The badge with the discount and the old price show only where the price rules allow it. Do not write a percentage, "cheapest" or an end time in the title. The check before publishing refuses these, because they come from the real prices only.

## Put it on a page

1. Select **Add to a page**, choose the page and the place on it.
2. Select **Add**. The showcase joins the draft of that page.
3. Publish the page.

## Choose when it shows

Set **Starts** and **Ends**. To repeat it on some days and hours, turn on **Repeat weekly**. There are ready kinds, such as **Weekend** and **Ramadan evenings**. The times are on the clock of the Market.

## Pause, copy or archive

- **Pause…** takes it off the site within a minute. The pages show nothing in its place. **Resume…** brings it back.
- **Copy…** makes a new draft with the same settings and no dates.
- **Archive…** is final. Take the showcase off every published page first.

The card **Performance** counts views, clicks and taps on **Add to cart**. The numbers are approximate. Use them to compare, not to pay anybody.

## Example

Omid wants a row of specials for every weekend. He makes a showcase with the source **Specials**, the order **Ending soonest**, and **Best sellers** as the fallback. He turns on **Repeat weekly** with **Weekend**, and an end date in December. He adds it to the home page and publishes both. From Saturday 00:00 to Sunday night buyers see the row. When there are only two specials, they see best sellers instead.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Not shown: too few products" | The source and the fallback found too little | Choose another source, or lower the smallest number |
| "Not shown: its source is not available", on the row in the page editor | The products of the source could not be read at the last check. A check runs every 15 minutes | Wait for the next check. If it stays, tell your developer, or choose another source |
| "Fix these before publishing" | The title claims something, or the colours are hard to read | Read the lines under it and correct them |
| "A published page still shows this showcase." | It cannot be archived while buyers see it | Take it off the page, publish the page, then archive it |
| "This page already holds 8 showcases." | A page has a limit | Remove one from the page first |
