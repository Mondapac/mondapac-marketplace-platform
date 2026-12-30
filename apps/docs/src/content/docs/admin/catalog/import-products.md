---
title: Import products
description: Add many platform products from one file, with their photos, after a check of every row.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - admin:/catalog/products/import
sources:
  - apps/admin/messages/en.json#catalog.import
---

Use a file when you have more than a few products to add. The panel checks every row first, and writes nothing until you say so.

- <i class="i-download"></i> **Where:** in the menu, under **Catalogue**, select **Products**, then **Import**.
- <i class="i-users"></i> **Who can use it:** admins with the permission to import products.

![The first step of the import, with the place for the file and the two templates](../../../../assets/admin/daily/import-products.webp)

## Prepare the file

1. Select **CSV template** or **XLSX template** to get a file with the right columns.
2. Write one product per row.
3. Save it. If you use formulas, turn them into plain values first.

| Column | What to write |
| --- | --- |
| **Title** | The name, up to 120 characters |
| **Description** | Plain text |
| **Main category** | The name of a category, as in **Categories** |
| **Product type** | A type that this market offers |
| **Storage temperature** | Ambient, Chilled or Frozen |
| **Tax category** | Leave it empty to use the one of the category |
| **Tax reason** | Only when the tax is not the one of the category |
| **Brand** | The name of the brand |
| **Barcode (GTIN)** | The 8, 12, 13 or 14 digits under the barcode |
| **Net quantity** | A number and a unit, for example 500 g |
| **Image files** | The names of the photos, with a line between them: `rice-1.jpg \| rice-2.jpg` |

Certificates are never imported. Products with sizes are not possible from a file yet. Add these by hand.

## Import it

1. Drag the file onto the page, or select **Choose file**.
2. Read the result: how many rows are ready, how many have errors, and what is wrong in which row. **Download error report (CSV)** gives you the list.
3. If the file names photos, select **Choose photos**, **Choose a folder** or **Choose a ZIP file**. The panel matches them by name. Then select **Upload … photos**.
4. Choose how the new products start. **Inactive** is safer, because you can look at them first.
5. If some rows have errors, correct the file and upload it again, or tick **Skip the … rows with errors**.
6. Select **Import … products**, then **Import**.

You can leave the page while it runs. You get a notification when it is finished.

## After the import

Select **View the imported products**. Look at a few of them, then tick them all, open **Bulk action** and select **Activate**.

## Example

You have 180 kinds of spices in a sheet. The check says: 176 ready, 4 with errors. Three have a wrong barcode, one has no storage temperature. You correct the four rows, upload the file again, add the photos as one ZIP file, and import them as **Inactive**. After a look at ten of them you activate all 180.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "No category with this name" | The name is not written as in **Categories** | Copy the name from there |
| "Not a valid barcode: the check digit is wrong" | A digit is wrong, or the sheet cut off a zero | Set the column to text, and type it again |
| "Image links are not fetched: add the picture in the photo step" | The file has web links | Use file names, and add the photos |
| "Another import of yours is still running." | Only one at a time | Wait for it to finish |
| "The import stopped after … products" | A limit or a fault. What was added is kept | Select **Retry the rest** |
