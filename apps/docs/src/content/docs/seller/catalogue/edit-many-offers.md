---
title: Edit many offers
description: Change prices and stock of many offers in one table.
reviewed: 2026-12-26
covers:
  - seller:/offers/new
sources:
  - apps/seller/messages/en.json#catalog.offers.inline
  - apps/seller/messages/en.json#catalog.quick-entry
  - apps/seller/messages/en.json#catalog.variants-table.file
  - apps/seller/src/catalog/offers-inline.tsx
---

You do not have to open every offer to change its price or stock. Choose the way that fits the job.

| The job                                                                | Use                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------- |
| <i class="i-tag"></i> A few changes in several offers                  | The cells of the **Offers** list                      |
| <i class="i-plus"></i> Prices and stock for offers you just added      | The table **New offers**                              |
| <i class="i-list-checks"></i> Many sizes of one offer                  | **Bulk actions** on the page of the offer             |
| <i class="i-file"></i> Many sizes of one offer, in a spreadsheet       | **Export CSV** and **Import CSV** on that page        |

- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them change prices or stock. You see only the cells you can change.

## Change prices and stock in the list

1. Open **Offers**. Narrow the list with the search, a tab or **Filter**.
2. Select a price or a stock number and type the new one. Press Enter to go to the next row.
3. An offer with several sizes shows a range, for example $9.50 – $16.00. Open it to see one row for each size.
4. Read the bar at the bottom. It counts your changes.
5. Select the save button in the bar at the bottom, for example **Save 6 changes**. Enter the code from your authenticator app if you are asked.

Nothing is saved until you do this. You can go to the next page of the list and keep typing: your changes come with you.

## Fill in new offers

After you select **Sell these** in [Add offer](/seller/catalogue/offers/), the table **New offers** opens with one row for each size.

![The New offers table. A row for each size with fields for the price and for the stock at each location, and its status](../../../../assets/seller/quick-entry.webp)

1. Type a price and the stock. Tab moves to the right, Enter moves down.
2. To give all sizes of a product the same stock, type it under **Stock for all sizes** and select **Apply to all sizes**.
3. Look at **Status**: **Ready**, **Needs price**, **Needs stock** and so on.
4. Select **Save drafts**, or the save button in the bar at the bottom. Then open the drafts, check that **Handling** is set, and submit them.

## Use a spreadsheet for one offer

1. On the page of the offer, select **Export CSV**.
2. Change the price, the stock, the SKU or the column that says if the size is on sale. Save the file as CSV.
3. Select **Import CSV** and choose the file.
4. Check the list of changes. Only cells that differ are shown.
5. Select the button with the number of changes, for example **Apply 3 changes**, then save.

Export the file again each time. An old file holds old stock, and the panel asks you to tick such a row before it uses it.

## Example: the Monday price round

The price of dates went up. Aisha opens **Offers**, searches "dates" and sees 6 offers. She types the new prices from top to bottom, pressing Enter after each. The bar says that 6 changes are waiting. She selects **Save 6 changes**. Five prices are live at once. The sixth was a large change and says "In review".

## If something goes wrong

| You see                                                                       | Why                                                | What to do                                                       |
| ----------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------- |
| "Saved 4. The confirmation was cancelled, so the rest are kept as drafts."    | You closed the window that asks for the code       | Select **Save** again                                            |
| "This stock changed somewhere else."                                          | An order came in while you were typing             | Check the number and save again                                  |
| "Not saved on another page"                                                   | A change on an earlier page of the list was refused | Go back to that page. The reason is under the number             |
| "Too many changes at once."                                                   | You saved a lot in a short time                    | Wait the minutes that the message shows, then save the rest      |
| "The file needs the column …"                                                 | A column of the exported file is missing           | Export the file again and change only the values                 |
