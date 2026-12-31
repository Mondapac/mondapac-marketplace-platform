---
title: Languages
description: Add a language, see what is left before it can be published, publish it, and limit translators.
reviewed: 2026-12-31
covers:
  - admin:/settings/languages
  - admin:/settings/languages/[language]
sources:
  - apps/admin/messages/en.json#languages
  - apps/admin/src/languages/**
---

A language has a state of its own in three places: the website with its emails, the seller panel and the admin panel. It can be published in one of them and still be a draft in the others. English is always there.

- <i class="i-globe"></i> **Where:** open **Settings**, then **Languages** under **General**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `languages.language.view`. To change it, it needs `languages.language.manage`. Publishing also asks for a two-step code.

![The languages of the Market with their state on the website and in the two panels](../../../../assets/admin/rest/languages.webp)

## The languages you start with

An Australian site starts with English, Persian, Arabic, Simplified Chinese and Hindi. Their texts come with the software and an AI wrote them. A worker loads them some minutes after the first start or an update, and publishes each language when its checks are done:

- on the website and in the seller panel: all four;
- in the admin panel: Persian and Arabic.

If a check is not done, the language waits as a **Draft** and the worker tries again. Open the language to see which check is left. The website's starting languages do not wait for the four legal pages: those pages stay in English. A language that you add yourself does wait for them.

Texts that a specialist should look at later have the mark **Needs human review** in [Translations](/admin/content/translations/). What you write, approve, turn off or remove yourself is never changed by an update.

## Add a language

1. Select **Add language** and choose it.
2. Confirm. The language is now a **Draft** in all three places. Nobody can choose it yet.
3. Translate the texts under [Translations](/admin/content/translations/).

## Publish it in one place

Open the language and choose the place. The list **Ready to publish?** shows each check and how far it is.

For the website and the buyer emails:

- The texts of the site and of the buyer emails are reviewed.
- The fixed lists, such as categories, are translated.
- The words for claims, such as halal, are ready in this language.
- The lawyer agreed that the legal pages can stay in English.
- A native reader signed off the language. This one is not required.

The lawyer's agreement you record with **Add sign-off**.

For the last line, a person who speaks the language reads the site and selects **Sign off**. You can publish without that. The line then says "Not reviewed by a native reader", and the **Publish** window asks you to tick **Publish without a native review**. The audit log keeps that you decided it. Somebody can still sign off later.

For a panel:

- All texts are reviewed.
- A second person approved the sensitive texts.
- Somebody opened the main pages and marked them as seen. For the languages you start with, this check may come with the software; the line then says so.

When every other check is done, select **Publish** and enter your two-step code. The person who signed the native review cannot publish the same language, and the person who published it cannot sign its native review.

**Preview on site** shows the language before buyers can choose it.

## Names that need human review

This list stands under the checks of a language that you added. It counts the names of categories, attributes, attribute values, tags and certificates that AI wrote and that nobody who knows the language has read yet. The site uses these names already, and the mark never stops you from publishing.

- **Mark all as not reviewed** marks every translated name of a list. Use it after you import a file with names that AI wrote.
- **Download names to review** gives an Excel file with the English beside each name, for the person who reads them.
- **Mark as reviewed** shows the marked names of a list and takes the marks off. The names stay as they are.
- To correct a name, change it on its own page, for example under **Categories**. Its mark then goes away.

To mark names, the role needs `languages.translation.approve`.

## Turn a language off

Select **Turn off** and give a reason. The window says how many buyers use the language now. They see English and get one notice in their account. The translations are kept, so you can publish it again later.

## Limit a translator

Under **Translators** you limit a person to some languages and places. A translator needs both: a role that may edit translations, and an entry here. Without an entry, only people who manage languages can translate.

## Example

The Persian texts of the admin panel are ready, but those of the website are not. Omid opens **Persian**, chooses **Admin panel**, looks at the preview, marks the pages as seen and publishes. Admins can now choose Persian in their profile. Buyers notice nothing.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "You signed the native review of this language, so someone else must publish it." | Two people are needed | Ask another admin to publish |
| "You published this language, so someone else must sign its native review." | Two people are needed | Ask another person who speaks the language to sign off |
| "No native reader has signed this language." | The box in the window was not ticked | Tick it, or ask a person who speaks the language to sign off first |
| "The names have changed since you opened this window. Read them again." | Somebody changed or marked a name meanwhile | The window shows the names as they are now: read them, then select **Mark as reviewed** again |
| "Some checks are not done yet." | Something changed since you opened the page | Reload it and look at the list |
| "This language is, or was, published … so it cannot be removed." | Only a draft that nobody ever saw can be removed | Turn it off instead |
