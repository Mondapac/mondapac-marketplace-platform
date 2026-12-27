---
title: Change the text of an email
description: Write your own words for an email, look at it as its reader does, publish it and go back to an earlier text.
reviewed: 2026-12-27
covers:
  - admin:/settings/emails/[mail]
  - admin:/settings/emails/open/[textId]
offByDefault:
  switch: Edited texts of the emails
  where: notifications.mailTexts.editing in config/markets/AU.json
  before:
    - The API, the workers and the admin panel of the release run everywhere
    - The admins who publish have the permission for it, which no role but Platform Administrator has at first
    - The whole path was tried once on the staging system, with the logo in the preview
sources:
  - apps/admin/messages/en.json#emails.editor
  - apps/admin/messages/en.json#emails.preview
  - apps/admin/messages/en.json#emails.publish
  - apps/admin/messages/en.json#emails.history
  - config/markets/AU.json#notifications
---

You can put your own words in the emails that the platform sends, such as the one about a shipped order. You change the words only: the look, the links and the details of the order stay the platform's.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Emails** under **Messages**, and select an email.
- <i class="i-users"></i> **Who can use it:** admins whose role includes editing the texts of the emails. Publishing is a permission of its own. Admins who only have the right to look see the text, the preview and the history.

What you save is a **draft**. People keep getting the text of today until the draft is published. While this feature is off, there is no **Publish** button. You can write a draft, look at it and send it to yourself.

## Write a text

1. Change the words in the open fields: the subject, the heading, the paragraphs and the words on the button.
2. Look at the **Preview**. It follows what you type. On a narrow screen, select **Preview** at the top.
3. Correct what is marked in red under a field. You can save a draft with mistakes, but not test or publish it. A line that starts with "Warning" is advice: it stops nothing.
4. Select **Save draft**.
5. Select **Send me a test** to get the email in your own inbox. On a narrow screen it is in **More actions**. The test has the words you saved last.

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

## Publish

1. Save the draft. While something still stands in the way, the line under the title says what.
2. Select **Publish**. The window shows each part that changes, with the words of now and the new ones.
3. If the email is sent in more than one language, choose what becomes of the translations:
   - **The meaning changed:** people who use another language get the English text until their translation is updated.
   - **Small fix, same meaning:** they keep getting the translation of today. This is for a typing mistake or a better word. It is refused when you add, remove or move a paragraph, or change a detail, a number or a word such as "not".

   There is no choice after the default text of the email changed: then the translations always have to follow.
4. Write a note if you like. It stays in the history for good, so write no personal data.
5. Select **Publish** and enter your two-step code. The code is for this email and these words only.

Emails use the new text within about 15 seconds. Emails already sent do not change. The platform sends an email and a notice about it to the admins who may publish, you too, and the history keeps every change. If your Market asks a second admin to look at such changes, the text is still in force at once, and the other admin finds it in **System requests**.

One admin can publish 10 times in an hour.

## See earlier texts and go back to one

Select **History**. On a narrow screen it is in **More actions**. Each version says who published it, when, what changed and the note. **Sent now** marks the one that people get.

- **Restore an earlier text:** open the version and select **Restore…**. Its words become the draft. Look them over, then publish.
- **Go back to the text of the platform:** open **More actions** and select **Reset to default…**. The default becomes the draft. Publish it to send it. The window asks about the translations here too. After **The meaning changed**, people who use another language get the English text until somebody approves the translation again under **Translations**, also when its words are the same as before.
- **Drop a draft:** open **More actions** and select **Discard draft…**. It cannot be brought back.

Restore and reset replace the draft you have. All three ask first, and none of them changes what people get.

To take every email back at once, see [Return all emails to their default](/admin/settings/emails/#return-all-emails-to-their-default).

## Example

The email about a shipped order opens with "Good news: a seller has shipped part of your order." You change it to "Your parcel has left the store." and select **Save draft**. The list now shows **Default** and **Draft** for this email. You send yourself a test and like it. Customers still get the old sentence. You select **Publish**, read the change once more and enter your code. The next customer whose order is shipped gets your sentence.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Take out the web address, email address or phone number" | Fake emails use them, so ours never do. The button has the link | Delete the address |
| "This reads like asking for a code, a password or payment details" | Your sentence names one of them close to a word that asks for something, such as "send", "enter" or "email", or asks for "it" in an email about a code or a password. The other words may stand in the locked sentence beside yours | Say it in another way, for example "If you cannot sign in, start again on the sign-in page." |
| "Put the detail back" | The email needs it, for example the order number | Select **Insert detail** |
| "… saved this email first" | Another admin saved a draft while you were writing | Select **Compare**. **Save draft** puts your words in place of theirs. **Use their text** drops yours |
| "The default text changed" | The platform's own text is different now | Select **Compare**, then **Keep my text**, or change your words |
| "The edited text is not used" | The edited text does not fit the email any more, so the default is sent | Correct the marked parts and save |
| **Publish** cannot be selected | There is no draft, or it is not saved, has mistakes, or says the same as the text of now | Read the line under the title |
| "This is more than a small fix" | A paragraph was added, removed or moved, or a detail, a number or a word such as "not" changed, so the translations have to follow | Select **Publish** again: **The meaning changed** is chosen now |
| "You have published as many texts as one hour allows" | The limit is 10 in an hour. The draft stays | Wait until the time shown there |
| "We could not tell whether it was published" | The connection failed before the answer came | Reload the page. **Edited** without **Draft** means that it was published |
| "It was not published, because this email changed in the meantime" | Another admin changed it, or its default text changed | Look at the page as it is now, then publish again |
| "The preview could not be loaded" | The connection failed | Select **Try again**. You can keep writing and save |
