---
title: Change the text of an email
description: Write your own words for an email, see how it looks to its reader and keep them as a draft.
reviewed: 2026-12-26
covers:
  - admin:/settings/emails/[mail]
  - admin:/settings/emails/open/[textId]
offByDefault:
  switch: Edited texts of the emails
  where: notifications.mailTexts.editing in config/markets/AU.json
  before:
    - The panel can publish a draft, show the history and take every email back to its default
sources:
  - apps/admin/messages/en.json#emails.editor
  - apps/admin/messages/en.json#emails.preview
  - config/markets/AU.json#notifications
---

You can put your own words in the emails that the platform sends, such as the one about a shipped order. You change the words only: the look, the links and the details of the order stay the platform's.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Emails** under **Messages**, and select an email.
- <i class="i-users"></i> **Who can use it:** admins whose role includes editing the texts of the emails. Others see the text and the preview.

What you save is a **draft**. People keep getting the text of today until a draft is published. While this feature is off, a draft cannot be published. You can write it, look at it and send it to yourself.

## Write a text

1. Change the words in the open fields: the subject, the heading, the paragraphs and the words on the button.
2. Look at the **Preview**. It follows what you type. On a narrow screen, select **Preview** at the top.
3. Correct what is marked in red under a field. You can save a draft with mistakes, but not test or publish it. A line that starts with "Warning" is advice: it stops nothing.
4. Select **Save draft**.
5. Select **Send me a test** to get the email in your own inbox. The test has the words you saved last.

### Details that are different for each reader

A name in curly brackets, such as `{orderNumber}`, is a detail that the platform fills in. Do not type an order number, an amount or a date by hand. Select **Insert detail** and choose it. The line under the field says which details have to stay.

### Paragraphs

- **Leave one out:** select **Remove** beside it. **Put back** brings it back. The button is there only where the email still makes sense without the paragraph.
- **Add one:** select **Add paragraph** and choose where it stands. An email can have up to three. Emails about signing in and account safety, and a few others, take none.

## Why some parts are locked

A locked part has the same words in every email, and the page says why:

- **It belongs to a detail,** such as the words beside a tracking number.
- **It protects the reader,** such as the line that says what to do about a sign-in that was not yours.
- **It is shared:** several emails say it in the same words.
- **It is a promise, a limit or a decision** that people can hold us to, such as "Prices and stock may change".

Some emails are locked as a whole. The security emails to admins are, so that nobody can weaken a warning. So are the emails about a certificate that expires: they say what the certificate counts for and what happens to the offers.

Where open and locked words make one paragraph, they stand together. Read them as one, so that your words do not say the opposite of the locked ones.

## Look at the email

- **Desktop** and **Phone** change the width.
- **Plain text** is what a reader gets whose mail app shows no pictures or colours.
- **Dark** shows the email inside a dark mail app. The email itself stays light.
- **The language** is there when an email is sent in more than one. If your words are not translated yet, the preview says so and shows the language that this reader would get.

The preview uses made-up details, and its links do nothing.

## Example

The email about a shipped order opens with "Good news: a seller has shipped part of your order." You change it to "Your parcel has left the store." and select **Save draft**. The list now shows **Default** and **Draft** for this email. You send yourself a test and like it. Customers still get the old sentence, because the draft is not published.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Take out the web address, email address or phone number" | Fake emails use them, so ours never do. The button has the link | Delete the address |
| "Put the detail back" | The email needs it, for example the order number | Select **Insert detail** |
| "… saved this email first" | Another admin saved a draft while you were writing | Select **Compare**. **Save draft** puts your words in place of theirs. **Use their text** drops yours |
| "The default text changed" | The platform's own text is different now | Select **Compare**, then **Keep my text**, or change your words |
| "The edited text is not used" | The edited text does not fit the email any more, so the default is sent | Correct the marked parts and save |
| "The preview could not be loaded" | The connection failed | Select **Try again**. You can keep writing and save |

To drop a draft, open **More actions** and select **Discard draft…**. It cannot be brought back.
