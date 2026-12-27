---
title: Delivery rules
description: Choose the delivery methods of a Market, and change the limits for fleets and for the minimum order of sellers.
reviewed: 2026-12-26
covers:
  - admin:/settings/delivery
sources:
  - apps/admin/messages/en.json#deliverySettings
  - apps/admin/messages/en.json#limits
  - apps/admin/src/delivery-settings/delivery-settings-panel.tsx
  - apps/admin/src/delivery-settings/delivery-rules.tsx
  - apps/admin/src/limits/use-limits.tsx
  - apps/api/src/modules/shipping/domain/delivery-limits.ts
  - apps/api/src/modules/sellers/domain/minimum-order.ts
  - apps/api/src/platform/dated-limits/limit.ts
---

This page holds the delivery rules of a whole Market: which methods buyers can choose, when same-day orders close, what is added to the price of a fleet, and the limits for fleet prices, order values and extra delivery cost. A fleet is a courier company, such as Uber Direct.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Delivery rules**.
- <i class="i-users"></i> **Who can use it:** admins whose role can see the delivery settings, see [Who can do what](#who-can-do-what).

## Change the methods, times and margin

1. Change what you need:
   - **Delivery methods:** pickup, instant, same-day and scheduled delivery. A method that is off is unavailable for every seller.
   - **Same-day cut-off:** orders placed from this time are no longer same-day. It is read in the time zone of each seller.
   - **Scheduled delivery:** how many days ahead buyers can book, and how long a window is.
   - **Delivery margin:** what the buyer pays on top of the price of the fleet, and how the total is rounded up.
2. Where the Market reviews delivery changes, which is the default, write a note under **Review**. Without it the page does not save.
3. Select **Save**. A window lists what changes for buyers and sellers.
4. Confirm it. The change is live at once. Where changes are reviewed, it also opens a review, and an admin can bring the old values back from there.

The methods that one seller supports are set on the page of that seller.

## Change a limit

The tables **Limits for fleets** and **Minimum order of sellers** are not part of **Save**. Each limit changes on its own.

1. Select **Change** in the row.
2. Write the new amount. The window says from when it will count.
3. Write the reason. Other admins see it in the history.
4. Select **Change now** or **Schedule change** and enter your two-step code. The code works for this one change only.

| Setting | First value in Australia | Lowest and highest | When a change starts |
| --- | --- | --- | --- |
| **Extra delivery cost before admins are alerted** | $10 | $0 to $50 | Higher: after 72 hours. Lower: at once |
| **Lowest price a fleet may quote** | $5 | $1 to $50 | Lower: after 72 hours. Higher: at once |
| **Highest price a fleet may quote** | $100 | $10 to $500 | Higher: after 72 hours. Lower: at once |
| **Most valuable order for Uber Direct**, **Zoom2u** and **DoorDash Drive** | $500 each | $1 to $1,000 | Higher: after 72 hours. Lower: at once |
| **Most valuable order for Australia Post** | $500 | $1 to $5,000 | Higher: after 72 hours. Lower: at once |
| **Highest minimum order** | $1,000 | $10 to $10,000 | Higher: after 72 hours. Lower: at once |

Good to know before you change one:

- **Extra delivery cost before admins are alerted** never stops a delivery. When another fleet takes over a paid order, Mondapac pays the whole difference. Above the limit, admins also get an alert.
- **Most valuable order:** the contract of a fleet can have a maximum of its own. Check it before you go higher, because a lost parcel above it may not be covered.
- A lower **Most valuable order** also counts for orders that are paid but not booked yet. If no other fleet can carry such an order, it needs another way of delivery.
- A price that a buyer already saw holds for up to 10 minutes. It is still charged in that time when you change the **Lowest price** or the **Highest price a fleet may quote**.
- **Highest minimum order:** a seller who already has a higher minimum keeps it until they change it.

## Cancel a change that waits

While a change waits, its row shows it under **Next change**. Select **View**, then **Cancel this change**, write a reason and enter a code. This works until one minute before the start.

A limit has one waiting change at a time. To choose another amount, cancel the waiting one first. **View history** shows the latest 100 changes: who, the amount before and after, and the reason.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Open the page, see the limits for fleets and their history | `shipping.delivery-settings.view` |
| Change the settings and the limits for fleets | `shipping.delivery-settings.manage`, which only Platform Administrators have |
| See the highest minimum order | `sellers.seller.view` |
| Change the highest minimum order | `sellers.minimum-order-limit.manage`, which only Platform Administrators have |

Nobody can change a limit while signed in as a seller.

## Example

The new contract with Uber Direct covers orders up to $800. Sara selects **Change** in the row **Most valuable order for Uber Direct**, writes 800 and "New contract covers $800", selects **Schedule change** and enters her code. 72 hours later, Uber Direct is offered for orders up to $800.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The lowest value must stay below the highest value" | The two would cross, now or when a waiting change starts | Choose another amount, or cancel the waiting change |
| "Another admin changed this meanwhile." | Someone was faster | Select **Load again** and look at the row |
| "This change has started, or starts within a minute" | It is too late to cancel | Make a new change back to the old amount |
| "The limits and times could not be loaded." | The amounts could not be read. The page never shows a guess | Select **Load again** |
