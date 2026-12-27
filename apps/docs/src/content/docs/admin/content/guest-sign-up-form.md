---
title: Guest sign-up form
description: Invite guests to make an account with a popup, with or without the first-order discount.
reviewed: 2026-12-26
offByDefault:
  switch: Guest sign-up forms, and the first-order discount in them
  where: the topics Sign-up forms for guests and Discounts Mondapac pays in Settings, Adviser answers
  before:
    - Bot protection is on, and the hourly limit of code emails fits the traffic
    - The Privacy policy and the Cookie policy describe the form and its comparison group
    - "For the discount only: the tax adviser's answer on Discounts Mondapac pays is recorded, and the topic is no longer on hold"
sources:
  - apps/admin/messages/en.json#content.popups.offer.sign-up
  - apps/admin/messages/en.json#content.popups.editor.look-help
  - apps/api/src/modules/storefront/application/popup-sign-up-offer.ts
---

A guest sign-up form is a popup in which a guest makes an account with an email address and a code. You write the words above the form. The form itself belongs to the site. You can promise the first-order discount in it.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **Popups**, then make a new popup and choose **Guest sign-up**.
- <i class="i-users"></i> **Who can use it:** admins who may edit popups. Another admin, who may approve popups, makes it live.

## Make a form

1. Write the **Headline**. Add a text and up to three benefits if you want them.
2. Under **Look**, choose **Text only**, **Picture and text** or **Designed picture**. The headline always stays above the form.
3. Under **Offer**, choose **None** or **First-order discount**.
4. Check who sees it and when. It starts with guests on the third page of their visit, and half of them never see it, so you can compare.
5. Select **Save to draft**, look at the **Preview**, and send it for approval.

## Promise the first-order discount

The amount and the terms come from **Settings › Promotions**. You do not type them. The site writes them under the headline, for example "$8 off" and "First order only · Min. spend $30."

- **In a text:** leave the amount out. Your headline and benefits stay when the discount stops.
- **On a designed picture:** the amount may be on it, and it must be exactly the amount of the discount. Nothing can read a picture, so the admin who approves the form compares them.

Each time you save, the form remembers the discount as it is at that moment. The form can be approved only while the discount is still the same and is running, or only waits for next month's budget.

### What guests see when the discount changes or stops

The form is never hidden because of its discount. Within about a minute, guests who open a page see the form as text only: the headline, the text and the benefits, with no discount and no picture. A form that is already open does not change.

| What happened | What guests see | What you do |
| --- | --- | --- |
| The month's budget is used up | The form without the discount | Nothing. It comes back by itself next month |
| The monthly budget is less than one discount | The form without the discount | Raise the budget in **Settings › Promotions** |
| The discount is off, or waits for the GST ruling | The form without the discount | Nothing. It comes back when the same discount runs again |
| The amount, the least spend or the cap was changed | The form without the discount | Check the texts and pictures, select **Save with the new discount** and send the form for approval |

While this lasts, the popup says **Shown without its discount** in the list, and **Needs attention** counts it.

## Example

The discount is $8 off a first order from $30. The designed picture says "$8 off your first order". On Monday somebody changes the discount to $10. Guests now see the form as text, without a discount. The designer makes a picture with $10, you save the form with it, and another admin approves it. Guests see the picture and "$10 off".

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The first-order discount was changed after this form was saved" | The approver would approve another discount than the one in the form | Check the texts and pictures, save the form and send it again |
| "Discounts paid by the platform wait for the GST ruling" | The discount may not run yet | Approve the form after the ruling, or choose **None** |
| "There is no first-order discount to link" | No discount is set up in this Market | Set it up in **Settings › Promotions**, or choose **None** |
| "The first-order discount is not running" | The discount or promotions are off | Turn it on in **Settings › Promotions**, or choose **None** |
| "The monthly budget of the first-order discount is less than one discount" | No order could get the whole discount | Raise the budget in **Settings › Promotions**, or choose **None** |
| "A percentage needs a cap before a form can promise it" | Without a cap the last orders of a month could get less than the form says | Set a cap in **Settings › Promotions**, or choose **None** |
| "Sign-up forms are turned off in this Market" | The lawyer's answer on **Sign-up forms for guests** is not recorded | You can write and send the form. It can be approved after an admin records the answer in **Settings**, **Adviser answers** |
