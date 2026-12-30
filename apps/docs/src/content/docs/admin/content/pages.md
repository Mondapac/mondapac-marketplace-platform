---
title: Pages
description: Find the pages of the buyer site, make a landing page, copy one, or take one off the site.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/content
  - admin:/content/pages/new
sources:
  - apps/admin/messages/en.json#content
  - apps/admin/src/content/pages/**
---

This list holds the pages of the buyer site that you can arrange: the home page and other site pages, information pages such as the terms, and landing pages for a campaign.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **CMS**, then **Pages**.
- <i class="i-users"></i> **Who can use it:** see [Who can do what](#who-can-do-what).

![The Pages list with the address, template, status and last publishing day of each page](../../../../assets/admin/rest/pages.webp)

## Two kinds of pages

| Kind | Examples | What you can do |
| --- | --- | --- |
| **Site pages** | Home, a category page, the cart, Terms | Change the content where the page allows it. You cannot make or remove one |
| **Landing pages** | A page for a sale, a season or a brand | Make, copy, schedule and archive them |

The column **Editing** says how much of a page you can change: **Full**, **Limited** or **Locked**. **Template default** means that nobody has published a change yet, so buyers see the page as it was built.

## Make a landing page

1. Select **New page**.
2. Under **Start from**, choose a ready arrangement such as **Sale campaign**, a saved layout, **Copy a page** or **Blank**.
3. Enter the **Page title** and the **Address**. The page opens at `/l/` followed by the address.
4. To let the product rows show one category, choose it under **Linked category**.
5. To show the page only for a time, fill in **Show this page from** and **Show this page until**.
6. Select **Create draft**.

The draft opens in the editor. Buyers see nothing until the page is published. See [Edit and publish a page](/admin/content/page-edit/).

## Take a page off the site

Open the **Actions** menu of the row and select **Archive**. You can send buyers who open the old address to another page: enter it under **Send buyers to**. Without it they see "page not found". An archived page cannot be changed or brought back, so copy it first if you may need it again.

A page that was never published can be deleted instead. Its versions are gone for good, and its address becomes free. Type the title of the page to confirm.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Look at pages and their versions | `storefront.page.read` |
| Make a page | `storefront.page.create` |
| Change a draft | `storefront.page.edit` |
| Publish and schedule | `storefront.page.publish` |
| Archive a page | `storefront.page.archive` |

## Example

Sara needs a page for a winter sale. She selects **New page**, starts from **Sale campaign**, calls it "Winter pantry sale" and gives it the address `winter-pantry`. The sale runs from 1 to 14 July, so she sets these days. She selects **Create draft**, fills in the showcases, and asks Omid to publish. On 1 July the page opens at `/l/winter-pantry`. On 15 July buyers no longer see it.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Another page already uses this address." | Two pages cannot share one address | Choose another address |
| "This address is reserved." | The site needs this word itself | Choose another address |
| "This page has been published, so it cannot be deleted. Archive it instead." | Only pages that buyers never saw can be deleted | Archive it |
| "This page is waiting to be published at a set time." | It has a schedule | Cancel the schedule first, then delete it |
