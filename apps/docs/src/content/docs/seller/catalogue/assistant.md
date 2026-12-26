---
title: The assistant and price lists
description: Ask questions about your offers, and turn a price list into new prices.
reviewed: 2026-12-26
covers:
  - seller:/offers/price-list
  - seller:/offers/bulk-edit
sources:
  - apps/seller/messages/en.json#assistant
  - apps/seller/messages/en.json#price-list
  - apps/seller/messages/en.json#bulk-edit
  - apps/seller/src/assistant/**
offByDefault:
  switch: AI
  where: No AI provider is approved for the Market (aiRouting in the Market file). The admin panel has a switch for each AI feature, and a plan can include the assistant.
  before:
    - The contract and the recorded evaluation of ADR-0052 for the chosen model.
---

The **Assistant** is a helper inside the panel. It answers questions about your offers and prepares changes. It never saves anything: you look at each suggestion, and you press **Save**.

- <i class="i-sparkles"></i> **Where:** select **Assistant** at the top of a page. To read a price list, select **Read a price list** in the assistant.
- <i class="i-users"></i> **Who can use it:** members of your team whose role includes the assistant, for example **Store Manager** or **Catalogue and Stock**. It can depend on the plan of your store.

## Ask a question

Type it in your own words, for example:

- <i class="i-help"></i> "Why isn't my offer live yet?"
- <i class="i-help"></i> "How is "You receive" worked out?"
- <i class="i-help"></i> "Raise the price of all dates by 5 percent."

The assistant sees only what you can see. It can be wrong, so check what matters on the page itself. It does not decide about certificates, and it does not give advice on health, allergies or religion.

Do not type private details of customers into the chat.

## Check a suggested change

When you ask for new prices or stock, the assistant prepares them and shows **Review suggestions**.

1. Select **Review suggestions**. A table opens with the price now and the new price.
2. Change a value, or drop the ones that you do not want.
3. Look at the label beside each one: **Goes live when saved**, or **Will be reviewed: a big change**.
4. Select **Save**. Enter your code if you are asked.

Suggestions wait for 30 minutes. After that, ask again.

## Read a price list

Use this when a supplier sends you new prices.

1. Open **Price list**.
2. Copy the rows from your spreadsheet with the header row, and paste them. Or choose a CSV or XLSX file.
3. Check that the prices include any GST, and select **Read the list**.
4. Look at **Match** for each row:

| Match                                                      | What it means                                         | What you do                                              |
| ---------------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------- |
| <i class="i-check"></i> **Already selling**                | You have an offer. The new price is beside the old    | Keep, change or drop it                                  |
| <i class="i-link"></i> **Matched**                         | Mondapac has the product, you do not sell it yet      | Select **Sell products** to make drafts                  |
| <i class="i-help"></i> **Likely** or **Pick one**          | It could be this product                              | Check it yourself before you go on                       |
| <i class="i-ban"></i> **Not on Mondapac**                  | Nobody sells it here                                  | Download the import file and [import it](/seller/catalogue/import/) |

5. Save the changes.

You can also select **Read a photo or PDF** and take a picture of a printed list. Then compare **every** name, barcode and price with the paper before you select **Match these rows**.

## Help with a product

On the product form you can also find:

- <i class="i-pencil"></i> **Write with AI:** a first text for the description, from your keywords. Read it and correct it. You are responsible for what it says.
- <i class="i-image"></i> **Read from label photo…:** fills in the food facts from a photo of the label. Check every allergen against the pack.

## Example: 60 new prices from a supplier

Yusuf gets a spreadsheet with 60 prices. He pastes it and reads the list: 48 rows are **Already selling**, 7 are **Matched** and 5 are **Not on Mondapac**. He drops two price rises that are too high for his customers and saves 46 changes. Three of them wait for our review, because they are large. He leaves the other 12 rows for tomorrow.

## If something goes wrong

| You see                                        | Why                                                  | What to do                                                       |
| ---------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------- |
| "Assistant is off"                             | It is not available right now                        | Work in the tables as usual. Nothing depends on the assistant    |
| "Available on higher plans"                    | Your plan does not include it                        | Select **Contact us about your plan**                            |
| "This month's messages are used"               | Your team has sent all messages of the month         | Wait until the date that is shown                                |
| "The suggestions have expired"                 | The 30 minutes are over                              | Read the list again, or ask again                                |
| "Changed since the list was read."             | Somebody changed this price in the meantime          | Change it on the page of the offer                               |
