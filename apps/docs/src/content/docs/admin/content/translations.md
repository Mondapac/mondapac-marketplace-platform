---
title: Translations
description: Translate the texts of the site, the emails and the panels, and approve the drafts that AI wrote.
reviewed: 2026-12-30
sidebar:
  order: 12
covers:
  - admin:/content/translations
  - admin:/content/translations/import
sources:
  - apps/admin/messages/en.json#translations
  - apps/api/src/modules/languages/application/bulk-approve-flow.ts
  - apps/api/src/modules/languages/domain/draft-subjects.ts
---

Every fixed text of the platform stands in this list, with its English and its translation: the buttons of the site, the emails to buyers, some pages and both panels. Here people translate, correct and approve them.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **CMS**, then **Translations**. Choose the language at the top.
- <i class="i-users"></i> **Who can use it:** admins whose role includes translations. Approving is a permission of its own. A translator can be limited to some languages and places, and sees only those.

A translation is used only when its status is **Done**. Until then people see the English text. A language that is not published yet shows its texts to nobody but you, in the preview.

## Translate or correct a text

1. Find the text. Search for its English, its translation or its key, or open the view **To translate**.
2. Click the cell in the column **Translation** and type.
3. Press Enter to save. The next row opens.

Names in curly brackets, such as `{name}`, are filled in by the platform. Keep them as they are.

Some texts show **Needs second approval** after you save: claims, consent, cookies, money, and other texts where a mistake hurts. Somebody else has to approve them. Until then people see the English, also when an earlier translation was in use.

## Approve AI drafts

AI may write drafts, but nobody sees a draft in use until a person approves it. The drafts stand in the view **Needs approval** with the mark **AI draft**. You can approve one from its **Actions** menu, or many together.

### Approve many together

1. Select **Approve AI drafts…** above the list.
2. Under **What to approve**, choose everything in the language, one place such as **All of Site**, or one area.
3. Read what is among the texts. The window counts the ones with a doubt, and the ones about money, certificates or claims, and deleting. A doubt means that a check was not sure about the words, or that nothing compared them with the English.
4. Read the sample of 20 texts. At least 10 of them have a doubt or one of these subjects, when there are that many.
5. Tick the box and select **Approve**.

One approval takes at most 5,000 texts. If there are more, do the same again for the rest. The window counts every text. The list shows equal texts as one row, so its numbers can be lower.

What happens then:

- **Most texts become Done.** Where the language is published, people see them within seconds. This includes texts with a doubt and texts about money, certificates, claims and deleting.
- **Texts about consent, cookies and the rules of reviews need a second person.** Yours is the first approval. Somebody else opens **Needs approval** and approves each of them.
- **Protected email texts**, such as those about signing in, ask for your two-step code. If you close that window, nothing is approved.
- **Drafts that a check refuses stay drafts.** Correct them in the list.

There is no button that takes an approval back. You can change any text afterwards.

### Correct them afterwards

A translator can go through the approved texts later. Open the view **All**, select <i class="i-sliders"></i> **Filter**, choose the field **AI text nobody has edited** and the value **Yes**, and select **Apply**. Add the field **Area** to work through one area at a time: the list shows at most 2,500 texts. It holds the AI texts that are in use and that no person has changed. A text leaves the list when somebody edits it, so it gets shorter as the work goes on. **Export…** gives the same list as a file.

A text that is right already stays in the list, because nobody had to edit it.

### Texts that need human review

AI also writes the difficult texts: legal words, claims such as halal, names of certificates, and texts whose meaning may be off. These get the mark **Needs human review**. You can approve and use them like any other text. The mark only says that a specialist translator should look at them later, and it stays after the approval.

1. Open the view **Needs human review**. Its number is the count for this language.
2. Compare the translation with the English.
3. If the words are wrong, type better ones. The mark goes away when you save.
4. If the words are right, open the **Actions** menu and select **Mark as reviewed…**. You can also select many rows and use the bulk action.

To send them to a translator, select **Translator file**, then **Download translator file…**, and switch on **Only texts that need human review**. When you upload the filled-in file, the texts the translator changed lose the mark. Mark the ones that were already right yourself.

## Work with a translator in Excel

A translator who does not use the panel can work in a file.

1. Choose the language and select **Translator file**, then **Download translator file…**.
2. Choose the area. A large area has several files, so also choose which one.
3. The translator fills in the column with the translation. The other columns stay as they are.
4. Select **Translator file**, then **Upload translator file…**, and choose the filled-in file.
5. Read the result. It counts the texts that are finished, that need a second approval, and that are refused. Nothing is saved yet.
6. Choose **Finished translations** if a person has checked them, or **Drafts** to check them in the list later.
7. Select **Save** and confirm.

Finished texts of a published language are on the site within seconds. Texts that need a second approval show in English until they are approved. Rows that are refused are left out, and each one says why. **Download refused rows** gives them as a file, to correct and upload again. A row without a translation is skipped and never removes a saved text.

If the English changed after the file was made, the row is refused. So an old translation never stands beside new English.

## Example

Sara uploads 3,200 Persian drafts. She opens **Approve AI drafts…** and chooses **Everything in Persian**. The window says that 90 have a doubt and 400 are about money, and that 12 need a second person. She reads the 20 texts, ticks the box and approves. 3,188 texts are Done. Omid approves the other 12. Next week a translator filters by **AI text nobody has edited** and the area **checkout**, and corrects eight words there.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Some of these drafts changed, so nothing was approved." | Somebody edited or uploaded a text while you read the sample | Read the new sample and approve again |
| "The approval stopped before the end." | The connection or the server failed on the way | Some texts may be approved already. Read the new sample and approve the rest |
| "A check refuses every draft that is left here." | For example the English changed after the draft was written, or the text makes a claim that the English does not make | Search for the text in the list and type a translation |
| "You wrote this text. A second person has to approve it." | The text needs two people | Ask somebody else who may approve |
| "Someone saved this text first." | Two people worked on the same text | Reload the page and look at their version |
| "This is not an XLSX file." | The translator saved the file in another format | Save it as an Excel workbook (.xlsx) and upload it again |
| "The file has no Persian sheet." | It is the file of another language, or the sheet was renamed | Use the file you downloaded for this language |
