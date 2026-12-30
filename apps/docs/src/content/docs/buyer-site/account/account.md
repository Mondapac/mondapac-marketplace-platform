---
title: Account
description: How buyers log in, what their account holds, and what the team can and cannot change for them.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - web:/account
  - web:/account/confirm-email
  - web:/account/confirm-email-change
  - web:/account/reset-password
  - web:/account/settings
  - web:/account/personalization
  - web:/account/delete
  - web:/account/food-preferences
  - web:/account/notifications
  - web:/cookies
  - web:/email/unsubscribe
sources:
  - apps/web/src/account/**
  - apps/web/src/consent/**
  - apps/web/messages/en.json#account
  - docs/modules/identity/notes.md
  - docs/modules/customers/notes.md
---

A buyer needs an account to pay, to follow an order and to keep addresses. Most questions about accounts are "I cannot get in", so this page begins there.

- <i class="i-user"></i> **Where on the site:** **Log in** in the header, then `/account`.
- <i class="i-users"></i> **Who sees it:** each buyer sees only their own account.

![The account page with the name, shortcuts and the latest orders](../../../../assets/buyer/account.webp)

## The ways to log in

| Way | How it works | Good to know |
| --- | --- | --- |
| **Code by email** | A 6-digit code, for a few minutes, only in the browser that asked | It also creates an account. Nothing else is needed |
| **Password** | Optional. The buyer adds it in **Settings** or with a link by email | A new password logs out all devices |
| **Google**, **Facebook** | One button, only when the method is on and its key is saved | An account that already exists is connected by the buyer, never by itself |

The site never says whether an address has an account. "If we can email …" is on purpose, so that the page does not tell strangers who has an account. Do not tell a caller either.

## "I cannot log in"

1. Ask for the words on the screen. They say most of it.
2. No email: check the spelling, the spam folder, and whether many codes were asked for in an hour.
3. Too many wrong codes: codes stop for some hours. A password still works, and a buyer without one can ask for a link.
4. "This account is not available": the account is blocked or closed. Look at the customer in the admin panel.

**Never ask for a code or a password, and never type one for a buyer.**

## What a buyer can change, and what not

| What | Who |
| --- | --- |
| Name, password, addresses, colours, language | The buyer |
| Email address | Only support, on the page of the customer. The buyer then confirms with a link and the password, and is logged out everywhere |
| Marketing emails | The buyer, in **Settings** or with the link in the email. Order emails always go |
| Cookies | The buyer, at `/cookies`. The choice is per browser and is kept for one year |

## Parts that are off at the start

| Part | Where it is switched on |
| --- | --- |
| **Delete account** | **Settings**, **Account deletion** |
| **Food preferences** | **Settings**, **Food data** |
| **Notifications on this device** | The technical team, in the Market file (`marketing.campaignEmails.pushMode`) |
| Separate choices for each kind of marketing email | The technical team, in the Market file (`notifications.emailKinds.enabled`) |

While a part is off, its button is not there, and its address leads nowhere or says so.

## Notifications

`/account/notifications` holds news about the buyer's reviews: checked, hidden, answered. News about orders comes by email.

## Example

A buyer writes from a new address: "I lost my old email, please change it to this one." Aisha does not simply change it, because anybody could write that. She asks her team lead how to make sure that it is the same person. Then she opens the customer, selects the button with three dots, then **Edit email…**, and sends the confirmation. The buyer confirms with the link and the password, and the old address gets a notice.

A buyer who has no password and also lost the old email cannot finish this. Do not look for a way around it: give the case to the Platform Administrator.
