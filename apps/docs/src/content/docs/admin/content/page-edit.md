---
title: Edit and publish a page
description: Arrange the modules of a page, preview it, publish it now or later, and bring back an old version.
reviewed: 2026-12-31
sidebar:
  order: 2
covers:
  - admin:/content/pages/[page]
  - admin:/content/pages/[page]/settings
  - admin:/content/pages/[page]/versions
sources:
  - apps/admin/messages/en.json#content
  - apps/admin/src/content/pages/**
---

A page is made of sections, and a section holds modules such as a banner, a shelf of products or a text. You change a draft. Buyers keep seeing the published version until somebody publishes the draft.

- <i class="i-layout"></i> **Where:** open **CMS**, then **Pages**, and select the page. The page has the tabs **Content**, **Settings** and **Versions**.
- <i class="i-users"></i> **Who can use it:** to change the draft, the role needs `storefront.page.edit`. To publish, it needs `storefront.page.publish`.

![The editor of a page with its sections, the modules in them, and the buttons Preview and Publish](../../../../assets/admin/rest/page-edit.webp)

## Change the content

1. Select **Add section** and choose how many columns it has.
2. In a column, select **Add module** and choose one. A module that needs more room is grey, with the reason, such as **Needs the full width.**
3. Fill in the module and select **Save to draft**.
4. To move a module, drag it by its grip, or use **Move to…** in its menu.
5. To hide a module without losing it, turn its switch off.

A mistake is no problem: **Undo** takes back the last move, removal or section change.

Some parts show **Locked block** or **Filled by the app**. The site needs them, so they stay in their place.

### The modules you use most

| Module | Use it for |
| --- | --- |
| **Showcase** | Products, brands or categories. You set it up once and can place it on several pages. See [Showcases](/admin/content/showcases/) |
| **Slider** | Large pictures that take turns. See [Sliders](/admin/content/sliders/) |
| **Shop by category** | Tiles of the top categories. As in the [menus](/admin/content/menus/), an empty category, or one that is switched off, is hidden |
| **Banner**, **Image and text** | One picture with words and a link |
| **Info strip**, **FAQ**, **Text** | Facts, questions and plain text |
| **Plan cards**, **Plan comparison** | The plans of a [program](/admin/memberships/programs/). Prices and benefits come from the program |

An older **Product shelf** can become a showcase: open its menu and select **Convert to showcase**.

## Change the settings

On the tab **Settings** you change the title, the address, the days the page is shown, and the text for search engines and for sharing. When you change the address, buyers who use the old one are sent to the new one. These settings are part of the draft too.

## Check it, then publish

1. Select **Preview** and look at **Desktop**, **Tablet** and **Phone**. **Open in new tab** shows the real buyer site. That link works once and for 15 minutes.
2. Select **Publish**. The window lists what changes for buyers, in words.
3. If the page holds showcases that are still drafts, tick the ones to publish with it.
4. Under **When**, choose **Now** or **At a set time**. For a page that should go back later, turn on **Go back to the current version later** and choose when.
5. Confirm.

What you change after scheduling is not part of the scheduled version. The note at the top of the page says when it goes live and has **Cancel schedule**.

### Legal pages need two people

The terms, the privacy page and other legal pages are published by an admin who did not change the draft, and with a two-step code. They cannot be scheduled. Each time you publish the Seller terms or the terms for buyers, they count as new terms, also after a small correction. What follows from it is set under [Law and tax rules](/admin/settings/law-and-tax-rules/).

## Bring back an old version

1. Open the tab **Versions**. **Timeline** shows who saved what and when. **Changes** lists what is different.
2. Select **Preview** to look at a version.
3. Select **Restore…** and choose what to bring back: **Content and layout only**, or also the page settings.
4. Select **Restore to draft**, check the draft, and publish it.

Give a version a name with **Name…**, such as "Before Ramadan", so you find it again.

## Example

The home page needs a Ramadan look for four weeks. Sara changes the draft: a slider on top, a showcase with dates, and a tinted section. Omid opens **Publish**, reads the list of changes, chooses **At a set time** for the first evening, and turns on **Go back to the current version later** for the day after Eid. Nobody has to work at night on either day.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "This page changed since you opened it." | Somebody else saved the same page | Reload it and make your change again |
| "A section without modules cannot be published" | A section is empty | Add a module or remove the section |
| "The text still has gaps to fill, marked with double curly brackets" | A legal text waits for a fact, such as the ABN | Fill in each gap in the draft |
| "You changed this draft, so you cannot publish this legal page." | A legal page needs a second person | Ask another admin to read and publish it |
| "Not shown: draft, not published yet" under a showcase | The showcase itself is not live | Publish the showcase, or tick it when you publish the page |
