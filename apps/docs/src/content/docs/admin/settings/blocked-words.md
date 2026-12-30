---
title: Blocked words
description: Keep the list of words that the platform refuses or holds, by language and category.
reviewed: 2026-12-30
covers:
  - admin:/settings/blocked-words
sources:
  - apps/admin/messages/en.json#blocked-words
  - apps/admin/src/blocked-words/**
---

This is the one list of words that must not appear, or that a person has to look at first. The texts of shops and products, the reviews and the assistant all use it.

- <i class="i-shield-check"></i> **Where:** open **Settings**, then **Blocked words** under **Catalogue**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `settings.content.view`. To change it, it needs `settings.content.manage` and a two-step code.

![The categories of blocked words, and what each area does with the words of a category](../../../../assets/admin/rest/blocked-words.webp)

## Categories decide what happens

Each word is in a category. The category says what each area does with it: **Refuse**, **Hold for a person** or **Do nothing**. The three areas are the catalogue and shop texts, the reviews and replies, and the assistant. Select **Categories** to change them.

Buyers and sellers never see the word. They see only that a text was refused or held.

## Add words

1. Choose the **Language** at the top.
2. Select **Add words** and enter them, one on each line.
3. Choose the category and write a note on why.
4. Select **Add words** and enter your two-step code.

For a long list, use **Import XLSX…**. The file is checked first, and nothing is saved until you confirm.

After that, select **Scan existing content**. It lists the shop names, descriptions and buyer names that already hold a listed word. It changes nothing. You open each record and correct it.

## Test a text

Select **Test a text**, paste a text, and you see what each area would do with it. Do this before you add a short word, because it can be a part of a good text.

## Remove a word

Select **Remove…** in the row. The word is no longer checked. It stays in the view **Removed**, so you can see later that it was there.

## Example

A new rude word appears in reviews. Sara tests a review with **Test a text**: it passes. She adds the word in English to a category that says **Hold for a person** for reviews, and tests again: held. The next review with the word waits for a moderator.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "This category still has live words." | Only an empty category can be archived | Move the words first |
| "The language would hold more words than the list allows." | The list is full | Remove words that nobody needs |
| "The file has no sheet with the language's English name." | The sheet has another name | Export first and use that file as a pattern |
