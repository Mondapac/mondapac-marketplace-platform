---
title: Import from a file
description: Add or change many products or offers with one spreadsheet.
reviewed: 2026-12-26
covers:
  - seller:/products/import
sources:
  - apps/seller/messages/en.json#catalog.import
  - apps/seller/src/catalog/import/**
---

If you have your products in a spreadsheet or another system, you do not have to type them again. Import reads a CSV or XLSX file, checks every row, and creates drafts.

- <i class="i-file"></i> **Where:** in the menu, under **Catalogue**, select **Import**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them import products, for example **Store Manager**. Your store must be approved.

![The Import products page. The choice between My products and Sell from the catalogue, and the box for the file](../../../../assets/seller/import.webp)

## Choose what the file is for

| Choice                                                        | What it does                                                  | Use it when                                    |
| ------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------- |
| <i class="i-package"></i> **My products**                     | Creates or updates your own products and the offers on them   | You make the goods, or nobody else sells them  |
| <i class="i-store"></i> **Sell from the catalogue**           | Creates offers on products that are already on Mondapac       | You know the product codes on Mondapac         |

## Prepare the file

1. Select **CSV template** or **XLSX template**. The page explains every column and marks the ones that are required.
2. Fill in one row for each product. A product with sizes has one row for each size, with the same title on every row.
3. In the column **Images**, write the file names of the photos, for example `dates-500g.jpg`.
4. Do not use formulas. Copy the cells and paste them as values.

:::note[Prices and stock are not read]
Price, cost, stock and certification columns are left out of the import. Set prices and stock on the offers afterwards. See [Edit many offers](/seller/catalogue/edit-many-offers/).
:::

## Import it

1. Choose what the file is for, then select **Choose file**. The page shows how large a file may be.
2. Wait while every row is checked. Nothing is saved yet.
3. Look at the result: **Ready to import**, **Errors** and **Warnings**.
4. If there are errors, correct them in your file and select **Upload a corrected file**. Or tick **Skip the rows with errors** to import the rest now.
5. Select **Import** and confirm it. You can leave the page while it runs.

## Add the photos

After the import, the page asks for the pictures that your file names.

1. Select **Choose photos**, **Choose a folder** or **Choose a ZIP file**.
2. Select the button with the number of photos, for example **Upload 12 photos**. Each photo goes to the product that lists its file name.

This step stays open for seven days after the import. Later, add photos on each product.

## Finish your products

The new products are drafts. Open them, check them, and submit them for review. Then set prices and stock on the offers.

## Example: 120 spices from a till system

Karim exports his list from the till, copies the columns into the template and uploads it. The result says 114 rows ready and 6 errors: a category is spelled wrong. He corrects the 6 cells and uploads the file again. All 120 are ready. He imports them, adds the photos from one ZIP file, and submits the first 20 the same day.

## If something goes wrong

| You see                                                   | Why                                                        | What to do                                                             |
| --------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------- |
| "Row 12 has a formula"                                    | Formulas are not read                                      | Copy the cells and use Paste values, then upload again                 |
| "The column … is missing"                                 | A required column has another name                         | Use the template, or rename the column                                 |
| "This file type can't be imported"                        | The file is not a CSV or XLSX, or it holds macros          | Save it as CSV or as a plain XLSX                                      |
| "The import was paused by a rate limit."                  | Many rows were sent in a short time                        | Wait a while and select **Retry the rest**. What was done is kept      |
| "Photos that were not added"                              | The name of the photo is not in the column **Images**      | Rename the photo as in your file, with the ending, and send it again   |
| You closed the page by mistake                            | Nothing is wrong: the import keeps running                 | Open **Import** again to see where it is                               |
