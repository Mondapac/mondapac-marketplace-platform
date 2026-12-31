---
title: Work with lists
description: Search, filter, sort and export any long list, and keep a filter as a tab of your own.
reviewed: 2026-12-31
sidebar:
  order: 5
sources:
  - packages/ui/src/list/super-list.tsx
  - apps/admin/messages/en.json#sales-lists
  - apps/admin/messages/en.json#catalog.products.saved
  - apps/admin/messages/en.json#lists-settings
---

Orders, products, sellers, customers and the other long lists of the panel all work the same way. Learn one and you know them all. The pictures here show **Products**.

- <i class="i-layout"></i> **Where:** on every page with a long list.
- <i class="i-users"></i> **Who can use it:** everybody who can open the page.

![The Products list after a search for "Lamb": tabs at the top, a search box with the buttons Filter, Sort and Columns, and a table](../../../../assets/admin/daily/list.webp)

## Find a row

1. Select a tab, for example **Active** or **All**. The number is how many rows it holds.
2. Type in the search box and press Enter. The grey text in the box says what it searches: names, codes, or order numbers.
3. Select <i class="i-sliders"></i> **Filter**, choose a **Field** and a **Value**, and select **Apply**. With **Add condition** you add a second one. A row must match all of them.
4. Each filter you set stands above the table as a small label. Select the <i class="i-x"></i> on it to remove one, or **Clear all**.

To show a colleague the same list, save the filter and share it, as below. On most lists the address of the page does not hold your search and filters. **System requests** is an exception: there you can copy the address.

## Sort, and choose columns

- <i class="i-arrow-down"></i> **Sort** changes the order, for example **Newest first**.
- <i class="i-columns"></i> **Columns** shows or hides columns and moves them up or down. This choice is for you only, in this browser. **Reset to default** brings the first setting back.

## Keep a filter as a tab

1. Set the search, the filters and the order you want. Some lists do not save the search text. The window then says **Not saved**.
2. Select **Save filter…** and type a name.
3. If your role may share, choose **Only me** or **Everyone**. **Everyone** gives the tab to every admin who can see the list.
4. Select **Save filter**.

**Manage filters** lets you rename, reorder, share or delete them. When you delete a shared filter, it disappears for everybody.

## Work on many rows

1. Tick the rows. To take every row of the filter, also on the other pages, tick the box in the head of the table and then select **Select all … in this filter**.
2. Open **Bulk action** and choose what to do.
3. Read the window that opens. It says how many rows change, what happens to them and whether it can be undone.

Rows that cannot be changed are skipped, and the panel tells you how many and why. Nothing is forced.

## Save the list as a file

1. Tick rows, or select all rows of the filter.
2. Open **Bulk action** and select **Export…**. Some lists have an **Export** button at the top instead.
3. Choose **CSV** or **XLSX**, and select **Export**.

In the review queues of offers and products, the export takes the whole filtered list. Ticked rows do not change it.

The file has the columns you see in the list, so choose the columns first. A file can hold personal details: keep it only as long as you need it. An export of shipments, invoices, refunds, delivery costs or customers is recorded on the page [Activity](/admin/audit-logs/activity/): your name, the list, the format and the number of rows, not what you searched for.

## Turn pages

Below the table you choose the **Rows per page** and go to a page. The Market can also show only **Previous** and **Next**: that is one setting for all lists, in **Settings**, **List paging**.

On a phone, a list shows cards instead of a table. The tabs, search and filters are the same.

## Example

Every Monday, Dana checks products that differ from the tax of their category. She opens **Products**, sets **Filter**, **Tax**, **Differs from category**, shows the column **Tax category**, and saves it as "Tax to check". Next Monday it is one click.

## If something goes wrong

| You see                                                        | Why                                            | What to do                                 |
| -------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------ |
| The list is empty, but you know the row exists                 | A filter or a tab hides it                     | Select **Clear all**, then the tab **All** |
| "A filter with this name already exists. Choose another name." | Names must differ                              | Type another name                          |
| "Too many products (…). Narrow the filter to … or fewer."      | One action takes a limited number of rows      | Filter more and do it in parts             |
| "Narrow the list to see more."                                 | A list stops after a very large number of rows | Add a search or a filter                   |
