---
title: Lists
description: The super list, and how to build one with search, filters, saved views and export.
reviewed: 2026-12-30
sources:
  - packages/ui/src/list/super-list.tsx
  - packages/ui/src/list/use-super-list-query.ts
  - apps/admin/src/catalog/products-list.tsx
  - apps/api/src/platform/list-query/**
  - apps/api/src/platform/list-export/**
---

A list that can have more than 50 rows is a **super list**. This is our name for a list with everything a busy person needs. All of them work in the same way, so a person learns it once.

## What it must have

- <i class="i-layout"></i> **Views bar.** Tabs that are always there, and the views people saved
- <i class="i-search"></i> **Search**
- <i class="i-sliders"></i> **Filters**, each shown as a small chip that can be removed
- <i class="i-arrow-down"></i> **Sort** and <i class="i-columns"></i> **columns**
- <i class="i-check"></i> **Selection**, also "select all that match", with actions for many rows
- <i class="i-download"></i> **Export** as CSV and XLSX
- <i class="i-list-checks"></i> **Page numbers** with the total. How many rows a page has is set under **Settings › List paging**
- <i class="i-keyboard"></i> **A phone layout**, where a row becomes a card

The model is the products list of the admin panel: `apps/admin/src/catalog/products-list.tsx`. When it gets something new, the others get it too.

## Build one, step by step

Example: a list of delivery partners.

**In the API**

1. Write one query that takes search, filters, sort and page, and gives rows and the total. Use the helpers in `platform/list-query`.
2. Every sort ends with the id. Without that, a row can be on two pages.
3. Add an index for the usual sort. Ask the database designer.
4. Export and bulk actions take **the filters**, not a list of a thousand ids. The API runs the same query again.
5. Register the list in the module, so that people can save views. See [lists](/developers/modules/lists/).

**In the panel**

1. Describe the query, and use `useSuperListQuery`. It keeps tab, search and page together.
2. Give `SuperList` the heading, the views bar, the filter, sort and columns panels and the table.
3. Ask the API again after each change, and keep the old rows on the screen until the new ones arrive.
4. Name the columns that stay on a phone.

**Test it**

- With nothing, with one row and with more than one page
- With a filter that finds nothing: the page says so and offers to clear it
- With a person who may see but not change
- Export with a filter: the file has the same rows as the screen

## Rules

- A bulk action says how many rows it will change, and afterwards how many it did and why some were left out.
- A shared view never shows more than the person may see. It holds only the choices, not the rows.
- Text that a stranger wrote is made safe in an export, because a spreadsheet can run a formula.
- A list inside one record, for example the orders of one customer, follows the same rules.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A row is on two pages | The sort does not end with the id |
| The total and the rows do not match | Two different queries. Use one for both |
| Saving a view is refused | The list is not registered, or the check does not know a filter |
| The list is slow on the last pages | The index for this sort |
