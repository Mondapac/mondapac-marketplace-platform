---
title: Shipments
description: Follow every parcel that a courier carries, find the ones with a problem, and compare the couriers.
reviewed: 2027-01-01
sidebar:
  order: 1
covers:
  - admin:/shipments
  - admin:/shipments/fleet-board
sources:
  - apps/admin/messages/en.json#shipments
---

One row for each parcel: the part of a paid order that one store sends with a courier. The platform books the courier by itself: for a **Scheduled** delivery when the store accepts the order, for **Instant** and **Same day** when the store marks the parcel ready. Stores never choose one.

- <i class="i-package"></i> **Where:** in the menu, under **Fulfilment**, select **Shipments**.
- <i class="i-users"></i> **Who can use it:** admins who can see orders. The fleet board has a permission of its own.

![The Shipments list with the tabs Waiting for courier, Problems, Courier booked, On the way and Delivered](../../../../assets/admin/daily/shipments.webp)

## The tabs

- <i class="i-clock"></i> **Waiting for courier**: ready, but no courier is booked. The longest waiting stands first.
- <i class="i-alert-triangle"></i> **Problems**: a person has to look.
- <i class="i-check"></i> **Courier booked**: the courier has not picked it up yet.
- <i class="i-package"></i> **On the way**: the courier has the parcel.
- <i class="i-check"></i> **Delivered**: it arrived.

Orders that the buyer collects are not here. They are in [Pickups](/admin/fulfilment/pickups/).

## Solve a problem

Look at **Problems** a few times a day.

| Problem | What it means | What to do |
| --- | --- | --- |
| **No courier found** | No courier took the parcel | Open the order and select **Book another courier…** |
| **Delivery failed or returned** | The courier could not hand it over | Ask the buyer about the address, then book another courier or refund |
| **Courier cancelled** | The courier gave the job back | Book another courier |
| **Courier booking unclear** | The courier's system did not answer, so it may or may not hold the job | Call the courier first. Then select **Mark as checked…** |
| **Cancellation not confirmed** | The courier did not confirm that the job is cancelled | Call the courier. Then select **Mark as checked…** |

You do these steps on the page of the order. See [One order](/admin/sales/order-details/). To get there, open the <i class="i-more-horizontal"></i> menu of the row and select **View order**. The same menu copies the tracking reference.

The column **Carrier progress** shows what the courier last reported. It can differ from **Stage** for a short time. Choose it under **Columns**.

**Late** in this column means that the courier expects to miss the promised time. Under it stands the new expected time, on the clock of the place of delivery. The mark goes away when the delivery ends. Only Mondapac Drive sends this news, and it is off by default.

## Compare the couriers

Select **Fleet board**, and choose **Today** or **Last 7 days**.

![The fleet board: active deliveries, problems and the usual time of each courier](../../../../assets/admin/daily/fleet-board.webp)

- <i class="i-package"></i> **Active now** counts open deliveries, whichever period you choose. **Problems** counts deliveries that failed or were cancelled in the period.
- <i class="i-clock"></i> **No status change** counts deliveries that have been silent for too long.
- <i class="i-chart"></i> **Median booked to delivered** is the usual time from booking to the door. Half of the deliveries were faster.
- <i class="i-zap"></i> **Feed health** says whether the courier still sends news, and when the last news came.

**Not active in this Market** means that the courier is switched off.

## Example

At 11 am the fleet board shows a courier with 14 active deliveries and 6 without a status change, and its last news came at 9:40. Its system has a fault. You call them, and tell the support team that the buyers' tracking is late. The parcels are fine.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| A parcel waits for a courier for an hour | No courier is free, or none serves the area | Open the order. If it says **Delivery needs a look**, book another courier. If not, wait: the platform is still looking |
| **Not available** under **Carrier progress** | The courier's news could not be loaded | Reload later |
| "The fleet board could not be loaded." | A short fault | Select **Try again** |
| A parcel is delivered, but the stage says **Shipped** | The last news has not come yet | Wait some minutes, then call the courier |
