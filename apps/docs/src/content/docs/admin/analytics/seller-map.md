---
title: Seller map
description: See where your sellers are, what they sell there, and which places have nobody close by.
reviewed: 2026-12-30
covers:
  - admin:/analytics/seller-map
  - admin:/analytics/seller-map/postcodes
sources:
  - apps/admin/messages/en.json#analytics.seller-map
  - apps/admin/messages/en.json#analytics.seller-map-postcodes
  - apps/admin/src/seller-map/seller-map-page.tsx
  - apps/admin/src/seller-map/postcodes-page.tsx
---

The seller map helps you decide where to look for new sellers. It shows the sellers of the whole Market, and you go down to a service area, a council area and a postcode.

- <i class="i-map-pin"></i> **Where:** in the menu of the admin panel, open **Analytics**, then **Seller map**.
- <i class="i-users"></i> **Who can use it:** admins who may see sellers and their access state. Store names and figures by postcode also need access to business details.

![The seller map with circles for the sellers of each place, the counts at the top and the list of service areas](../../../../assets/admin/rest/seller-map.webp)

A circle stands on the middle of a postcode. It is never the address of a shop. Circles that are close together are joined. Zoom in to split them.

## Move through the map

- Select a circle, or a name in the table, to go one level down. The **Back** button of the browser goes up.
- **Find a postcode or store** opens a place directly.
- **Business activity** shows only, for example, butchers. The sales always count every activity.
- Choose the period at the top. It decides who counts as **Selling**.

A link you share keeps the place, the period and the activity, but not an opened postcode.

## The three views

| View | Question | How to read it |
| --- | --- | --- |
| **Activity** | Who sells, and who does not? | Colours for **Selling**, **Not selling**, **Waiting for approval** and **Suspended** |
| **Sales** | Where are the sales? | A darker colour is more. It is the place of the seller, not of the buyer |
| **Coverage** | Where is nobody close by? | The distance of each postcode to the nearest approved seller with a product on sale. Choose a service area first |

**Selling** means approved, with a paid order in the period. The card beside the map says why the others do not sell, for example **No product on sale** or **Paused by the store**.

**Coverage** measures a straight line between the middles of two postcodes. It is not a delivery promise. It is as of now, so the period does not matter.

**Worth a look** lists at most three things: a place where many sellers are quiet, postcodes with nobody close by, and sellers who wait for approval.

## The list of postcodes

In **Sales** or **Coverage** of a service area, select **Show all**. You get every postcode with its council area, its nearest seller and its sales.

Use the tab **No seller nearby** and the filter for the activity to make a list for your next seller visits. The file you export holds postcodes, council areas and distances only. It has no sales and no store names.

## Example

Hadi wants more bakeries. He opens Greater Brisbane, chooses **Coverage** and the activity for bakeries. Eleven postcodes in the south are dark: the nearest bakery is far away. He selects **Show all**, filters on **No seller nearby** and exports the list for the team that visits shops.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The street map could not be loaded, so a plain map is shown." | The map service did not answer, or it has no key | The figures are the same. An admin can check the key in [Connections](/admin/settings/connections/) |
| Some sellers "are not on the map" | Their address has no postcode the map knows | Select the link to see them, and correct the address |
| **Too few sellers to show** | The sales of one shop would be readable | Look at a bigger place |
| No percentages | They show from 10 approved sellers | Nothing |
