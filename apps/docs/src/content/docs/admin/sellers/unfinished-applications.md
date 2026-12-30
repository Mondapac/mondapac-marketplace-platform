---
title: Remind a seller to finish an application
description: Send a reminder yourself, or let Mondapac send up to three.
reviewed: 2026-12-30
sources:
  - apps/admin/messages/en.json#sellers.progress.reminder
  - apps/admin/messages/en.json#seller-sign-up-setting.reminders
  - apps/admin/src/sellers/reminder-card.tsx
  - apps/api/src/modules/sellers/domain/application-reminder.ts
offByDefault:
  switch: The automatic reminders, Remind sellers automatically
  where: 'Settings, Seller sign-up. Sending one yourself always works'
  before:
    - The platform sends real emails
---

Many sellers start an application and do not send it. You can remind a seller by email, or switch on reminders that go out automatically.

- <i class="i-layout"></i> **Where:** open **Sellers** and select a seller that has not submitted anything yet. The card **Reminder** is below **Application progress**.
- <i class="i-users"></i> **Who can use it:** everyone who can see the seller sees the card. To send a reminder you need the permission to review sellers' business files.

## Send one yourself

Select **Send reminder**. The owner gets an email that says at which step the application stopped, or that it is complete and only has to be submitted. The card then counts it, for example "1 of 3 reminders sent."

This also works while the automatic reminders are off.

## Automatic reminders

Open **Settings › Seller sign-up** and turn on **Remind sellers automatically**. You need your two-step code. Reminders that wait to go out are dropped when you turn it off again.

When they are on, a seller gets a reminder 1, 3 and 7 days after they last worked on the application.

## The limits

- <i class="i-check"></i> One application gets at most 3 reminders, yours and the automatic ones together.
- <i class="i-clock"></i> You can send one reminder in 24 hours.
- <i class="i-ban"></i> Every email has the button **Stop these reminders**. After that nobody can remind this seller again, also not by hand.
- <i class="i-ban"></i> Nothing goes out while you do not accept new sellers, or when the seller's address is outside the areas that take sellers.
- <i class="i-calendar"></i> An application that nobody worked on for more than 30 days gets no automatic reminder.

## Example

Leila filled in her business and stopped at the address on Monday. On Tuesday she gets the first email: "You're on step 3 of 4". She does nothing. On Thursday she gets the second one, opens the application, fills in the address and sends it. No more reminders go out.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| There is no **Send reminder** button | All 3 were sent or the seller stopped them: the card says which. If it says neither, your role cannot review sellers | Phone the seller if it is important, or ask an admin who can |
| There is no **Reminder** card | The seller has already submitted or was refused, the address is outside your areas, or there is no owner yet | Nothing, or open the area, or send the invitation again |
| "A reminder went out in the last 24 hours. Try again tomorrow." | You or the automatic reminders were faster | Wait a day |
| "This seller can't be reminded now: they have submitted, or you're not accepting new sellers." | One of the two happened after you opened the page | Nothing. The page shows the seller as they are now |
| The seller says no email came | It goes only to the owner's sign-in address, and only when that address is confirmed | Ask the seller which address they sign in with, and whether they confirmed it |
