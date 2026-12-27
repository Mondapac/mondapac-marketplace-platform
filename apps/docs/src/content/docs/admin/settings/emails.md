---
title: Emails the platform sends
description: Find any email the platform sends, see who gets it and when, and send yourself a test.
reviewed: 2026-12-27
covers:
  - admin:/settings/emails
sources:
  - apps/admin/messages/en.json#emails.list
  - apps/admin/messages/en.json#emails.test
  - apps/admin/messages/en.json#emails.reset
  - apps/admin/messages/en.json#emails.return-all
---

This list has every email that the platform sends by itself: to customers, sellers, agents, admins and the support team. Emails of a campaign are not here. You write those in the campaign.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Emails** under **Messages**.
- <i class="i-users"></i> **Who can use it:** admins whose role includes the texts of the emails. Sending a test needs the right to edit them too, and returning all emails to their default needs the right to publish them.

## Find an email

1. Choose a view: **All**, one group of readers, **Edited** or **Needs attention**.
2. Search by the name, the subject or any words of the email.
3. Select <i class="i-sliders"></i> **Filter** to narrow the list by topic, text, translation or last change.
4. Select the row. The email opens with its text and a preview.

Some emails stand in the list twice, because they have two versions. The line under the name says when each one is sent.

## The language of an email

A customer gets an email in their own language when that language is published and every text of the email is translated. If one text is missing, the whole email is in English, so an email never mixes two languages.

- **An email that somebody asks for while signed out,** such as a sign-in code or a new password, is in the language of the page they asked from.
- **Any other email about their account** is in the language they chose in their account.
- **Emails to sellers, agents and admins** are in English.

## What the list tells you

| You see | It means |
| --- | --- |
| **Default** | People get the text that comes with the platform |
| **Edited** | People get a text that an admin wrote |
| **Draft** | An admin wrote a text that is not published. People do not get it |
| **View only** | Nobody can change it here: a security email to admins, or an email whose parts are all fixed |
| **Edited text not used** | The edited text does not fit the email any more, so the default is sent |
| **Default text changed** | The platform's own text changed after the email was edited. The edited text is still sent |
| **Translation out of date** | The text changed, and the languages named there still have to follow |

## Send yourself a test

1. Open the menu of the row and select **Send me a test…**. You can also tick up to 10 emails and select **Send me a test** once for all.
2. Select **Send test**.

The test goes to your own address and to nobody else. Its subject starts with [Test] and its details are made up. If the email has a draft, the test has the draft.

## Go back to the default text

Open the menu of the row and select **Reset to default…**. For an edited email the default text becomes the draft, and the edited text is still sent until that draft is published. For an email that only has a draft, the draft is deleted. You cannot bring it back.

## Return all emails to their default

This is for an emergency, for example when wrong texts went out and there is no time to look at each email.

1. Open **More actions** at the top of the list and select **Return all emails to default…**. The window says how many emails change.
2. Select **Return all to default** and enter your two-step code.

Emails have their default text within about 15 seconds, also while the editing of emails is switched off. Emails already on their way may still have the edited text. Drafts stay, and each edited text stays in the history of its email, so you can [restore it](/admin/settings/email-text/#see-earlier-texts-and-go-back-to-one). People who use another language get the English text until somebody approves the translations again. The platform sends an email and a notice to the admins who may publish.

## Example

A customer says that the email about a shipped order looks wrong. Search for "shipped", open the menu of the row and select **Send me a test…**. A minute later you have the same email in your own inbox, with a made-up order number.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Your own email address is not confirmed yet" | A test goes to confirmed addresses only | Confirm your address, then try again |
| "Not sent: the draft has mistakes that must be put right first" | The draft has words that an email may not have | Open the email, correct the marked parts and save |
| "Not sent: you have used the tests of this hour" | The number of tests in an hour is limited | Wait until the time shown there |
| "The translations could not be checked" | The list cannot tell now which translations are behind | Reload the page |
