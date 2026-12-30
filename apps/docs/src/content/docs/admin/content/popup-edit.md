---
title: Create a popup
description: Write a popup, link its offer, choose pages and times, and send it for approval.
reviewed: 2026-12-30
sidebar:
  order: 6
covers:
  - admin:/content/popups/new
  - admin:/content/popups/[popupId]
sources:
  - apps/admin/messages/en.json#content
  - apps/admin/src/content/popups/**
---

Here you write one popup. You save a draft as often as you like, and send it for approval when it is ready.

- <i class="i-layout"></i> **Where:** open **CMS**, then **Popups**, and select **New popup** or the name of a popup.
- <i class="i-users"></i> **Who can use it:** admins whose role has `storefront.popup.edit`.

![The editor of a popup with the parts Content, Offer, Where, When and Order, and the button Preview](../../../../assets/admin/rest/popup-edit.webp)

## Choose the format

| Format | Use it for |
| --- | --- |
| **Popup window** | One message with a button, or one designed picture |
| **Top bar** | One short line at the top of the page |
| **Popup window, sign-up form** | Asking guests to make an account |

The format cannot change later. A ready starting point fills in the first texts. It never fills in an amount or a date.

## Fill in the popup

1. **Content:** the headline, the text, the button and what it opens. Describe the picture for people who cannot see it.
2. **Offer:** link the first-order discount, a platform offer or a product on special. The site then writes the amount itself, and hides the popup when the offer stops.
3. **Where:** every page, or only the kinds of pages you choose. You can also choose devices and delivery areas. Popups never show on the cart, the checkout, the sign-in, the account and the legal pages.
4. **When & how often:** when it opens, how often one browser sees it, and its first and last day. **Gentle** shows it once. To stop the popup together with its offer, turn on **End with the offer**.
5. **Order:** the popups that share a page with this one. Move it up or down.
6. Select **Save to draft**, then **Preview**.
7. Select **Send for approval**.

**Amounts, percentages and dates that you type are not checked against the offer.** Link the offer and leave the numbers out of your text.

When you save a change while the draft waits for approval, the request is withdrawn. Send it again.

## The sign-up form

This form is for guests only. The email field, the code and the small print belong to the site. Under **Comparison group** you can keep the form away from a share of the guests, so you can measure what it does.

It can be written and sent now, but approved only after the lawyer's answer about sign-up forms is recorded. See [Adviser answers](/admin/settings/adviser-answers/) and [The sign-up form for guests](/admin/content/guest-sign-up-form/).

## After it is live

A popup that is live does not change when you save. You make a new draft, and buyers see the approved version until the new one is approved. **Versions** lists the old ones. **Restore…** copies one into a new draft.

## Example

Nadia wants to tell buyers about 10% off dates in Ramadan. She makes a **Popup window**, writes "Dates for your iftar table", links the platform offer, chooses the home page and the category Dates with its subcategories, **Gentle**, and turns on **End with the offer**. She sends it. Omid sees that the headline has no number, and that the site writes "10% off" by itself, and approves.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Links are not allowed in the text." | A text holds a web address | Use the button to open a page |
| "Hidden on the site: the offer has ended." | The linked offer is over | Link another offer |
| "Without a phone picture, phones show the designed picture smaller." | The words may be too small on a phone | Add a phone picture |
| "The offer was extended, and this popup still ends on the old date" | The end was fixed when it was approved | Select **Create a draft with the new end** and send it |
