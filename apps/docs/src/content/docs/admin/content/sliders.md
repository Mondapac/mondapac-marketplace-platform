---
title: Sliders
description: Build a slider with several slides, plan its slides over time, and take one off the site at once.
reviewed: 2026-12-31
sidebar:
  order: 4
covers:
  - admin:/content/sliders
  - admin:/content/sliders/[sliderId]
  - admin:/content/sliders/schedule
  - admin:/content/slides
  - admin:/content/slides/new
  - admin:/content/slides/order
  - admin:/content/slides/[slideId]
  - admin:/content/slides/[slideId]/placement
  - admin:/content/slides/[slideId]/versions
sources:
  - apps/admin/messages/en.json#content
  - apps/admin/src/content/sliders/**
---

A slider holds several slides that take turns in one place of a page, such as the top of the home page.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **CMS**, then **Sliders**. The old page **Slides** leads here too.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `storefront.slide.read`. Editing and publishing are permissions of their own. Who may edit but not publish uses **Send for approval**.

![A slider in the editor with its slides and the switch of each one](../../../../assets/admin/rest/slider.webp)

## Choose the view

| View | What buyers see |
| --- | --- |
| **Hero** | One slide over the full width, for the top of a page |
| **Peek** | One large card and the edge of the next one |
| **Cards** | A row of picture cards under a title. It needs at least three cards |

## Build a slider

1. Select **Create slider**, enter a name, and start empty, from a copy, or from a slider file. Then choose the view on the tab **Display**.
2. Select **Add slide**.
3. Upload a picture, choose the part to use, and drag the ring to the **Important point**. Phones cut the picture around it. You can add a tall **Phone picture**.
4. Write what the picture shows under **Describe the picture**. If the words are in the picture, write all of them.
5. Add the headline, the text and the button.
6. Under **Opens**, choose a page, category, product, store or brand.
7. Under **When**, choose **Always**, **Dates**, **Every week** or **With an offer**. For **Every week**, an end of 00:00 is the end of the day. A slide with an offer shows only while the offer runs.
8. Close the slide with **Done**, then select **Save draft**.
9. Select **Preview slider**. With **Show as on** you see another day. **Preview page** shows the whole page.
10. Select **Publish**.

Under **Display** you also set the height, whether it moves by itself, and which slide shows when no other one is live. That slide is the fallback slide.

To put a slider on a page, open the page, select **Add module**, then **Slider**.

## The switch of a slide works at once

**Publish** sends the texts, pictures, order and dates of the whole slider to the site. The switch **On site now** is different: it takes one slide off or puts it back at once, without **Publish**.

**Pause…** takes the whole slider off the site within a minute. **Resume…** brings it back.

## Plan ahead

**Schedule** shows the next 30 days of every published slider. A bar is the time of a slide. **Gaps** show where only the fallback slide, or nothing, is on the page.

## Use a slider in another Market

**Copy to another Market…** saves the slider as a file. In the other Market, select **Create slider** and choose the file. Add the pictures again and check each link there.

## Numbers

**Performance** shows how often each slide was shown and clicked. The numbers are approximate, and are kept for 13 months. Buyers who ask sites not to track them are not counted.

## Example

Sara plans the slides for June. Slide 1 is the fallback slide: it shows only while no other slide does. Slide 2 follows the platform offer "Winter pantry", so it appears and leaves with the offer. Slide 3 shows every Friday from 16:00 to 23:00. She publishes. In the **Schedule** she sees no gap.

On a Friday a shop on slide 3 closes. Sara turns the switch of that slide off, and it is gone at once.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Before you can publish" with a list | Something is missing, often the picture description | Correct each line |
| **Not showing** and a locked switch | Buyers cannot open the link of the slide | Select **Fix link**, choose another page and publish |
| "The site shows up to 8 slides at the same time." | Too many slides are on | Turn another one off first |
| "A page still holds this slider." | It cannot be archived while it is on a page | Take it off the page and publish the page |
| "Another administrator changed this slider." | Two people edit it | Reload the page |
