---
title: Add a product
description: Describe your own product, step by step, and send it for review.
reviewed: 2026-12-30
covers:
  - seller:/products/new
sources:
  - apps/seller/messages/en.json#catalog.edit
  - apps/seller/messages/en.json#catalog.create
  - apps/seller/src/catalog/edit-form.tsx
---

Add your own product when it is not on Mondapac yet. For a branded product, search for it first: adding an offer to a product that exists takes a minute. See [Offers](/seller/catalogue/offers/).

- <i class="i-package"></i> **Where:** in the menu, under **Catalogue**, select **Products**, then **Add product**.
- <i class="i-users"></i> **Who can use it:** members of your team whose role lets them change products, for example **Store Manager** or **Catalogue and Stock**.

![The Add product page. The title and description on the left, the status and the list of what is still missing on the right](../../../../assets/seller/product-new.webp)

## What to have ready

- <i class="i-image"></i> Clear photos on a plain, light background. A photo should be at least 1000 pixels on its longest side.
- <i class="i-tag"></i> The barcode, if the pack has one.
- <i class="i-list-checks"></i> For food: the label, with the ingredients, allergens and nutrition panel.
- <i class="i-package"></i> The weight and size of the packed product.

## Create the draft

1. Select **Add product**.
2. Write the **Title**, for example "Raw honey, 500 g". Write what it is, not how good it is.
3. Write the **Short description** and the **Description**.
4. Choose a category. You can choose up to 3 in the same department, and the first is the primary one.
5. Check the **Tax category**. It decides the GST on the product. The category fills it in when it can. If you change it, write why.
6. Choose the **Storage temperature**: **Ambient**, **Chilled** or **Frozen**.
7. Under **Your offer**, choose the **Product type**: **Simple** for one size, **Configurable** when you sell more than one size or colour. Choose the condition and type **Your SKU**, your own code for the product, for example `HONEY-500`.
8. Select **Save draft**. More sections open: product details, tags, sizes and photos.

:::caution[No certification words in the text]
Do not write words such as "halal" in the title or the description. A certification is shown as a badge on your offer, after we check your certificate. See [Certificates](/seller/settings/certificates/).
:::

## Fill in the details

1. Under **Net quantity**, type how much the pack holds, for example 500 g.
2. Under **Product details**, choose the **Brand** and the **Country of origin**, and fill in the other fields. Which fields you see depends on the category.
3. Save again. **Status** tells you if a required field is still empty.

## Add photos

1. Go to **Photos** and select **Add photos**, or **Take a photo** on a phone.
2. Turn the photo or trim its edges if you need to, then select **Send photo**.
3. Select **Make main** under the photo that customers should see first.

You can use JPEG, PNG or WebP. The page tells you when a photo is too small, dark or blurry. Every photo is checked by us before customers see it.

## Add sizes

Do this only when you sell the product in more than one size, colour or other type.

1. Under **Variants**, choose what the product comes in, for example size. You can choose up to two.
2. Choose the options you sell, for example 250 g, 500 g and 1 kg.
3. Tick the combinations you sell.
4. Add a barcode, shipping weight and photos for each size if they differ.

A product that you published in one size can get sizes later: open it and select **Add sizes**. It keeps its price and stock, but you cannot undo this step.

## Fill in the food facts

For food, copy the **Food facts** from the pack label: diet, allergens, ingredients and nutrition.

- <i class="i-check"></i> Mark every allergen as **Contains**, **May contain** or **None**.
- <i class="i-check"></i> Turn on **Allergen statement complete** only when you have checked the whole list against the label.
- <i class="i-copy"></i> If you have another product with the same recipe, select **Copy from another product…**, then check every value against this label.

If you use the panel in another language, each allergen and diet also shows its English name, for example "شیر / Milk". Compare that name with the pack.

People with allergies rely on what you write here. If you are not sure, ask the maker.

## Send it for review

1. Look at **Status** on the right. It lists what is still missing, for example "add a title".
2. Select **Submit for review**.
3. Set the price and stock of your [offer](/seller/catalogue/offers/) while you wait. You need a [stock location](/seller/settings/stock-locations/) first.
4. When we approve the product, open its offer and submit it too, if it is still a draft.

We tell you the answer by email and in your notifications. If you have not been approved as a seller yet, you can prepare products as drafts and send them for review later.

## If a value is missing

If a list does not have the value you need, for example a country or a material, select **Suggest a value** under the field. See [Value and tag suggestions](/seller/requests/suggestions/).

If your brand is not in the list, type it as it is written on the pack. If you make or own the brand, turn on **This is my own brand** and select **Propose this brand…**. Our team reviews it, and you see the state of the proposal under the brand field.

## Example: Raw honey in two sizes

1. Aisha creates "Raw honey" in the category Honey. The tax category fills in by itself.
2. She chooses **Ambient** and types the SKU `HONEY`.
3. She saves the draft, chooses size as the option, and ticks 250 g and 500 g.
4. She adds two photos and copies the nutrition panel from the jar.
5. The status says that nothing is missing. She selects **Submit for review**.
6. While she waits, she sets $9.50 and $16.00 as the prices and 40 jars of each in stock.

## If something goes wrong

| You see                                                              | Why                                                               | What to do                                                        |
| -------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| "Product text can't include certification words like "halal"."       | A certification is a badge, never text                            | Take the word out and add the badge to the offer                  |
| "This category isn't part of your business activity."                | Your store is approved for other kinds of goods                   | Choose another category, or select **Request a change…**          |
| "Your market does not let sellers add products yet."                 | Mondapac has switched this off                                    | Sell products that are already in the catalogue                   |
| "Product … already carries one of your barcodes."                    | The product is already on Mondapac                                | Add your offer to that product instead of making a new one        |
| "A brand with a similar name is already waiting for review…" | You or another store proposed it, and we have not decided yet | Wait for our answer. If you did not propose it and it is your brand, contact us |
| The **Submit for review** button does not work                       | Something is missing                                              | Read the list under **Status**. Save the draft first if it says so |
