---
title: Your profile, security and sessions
description: Sign in, protect your account, and see where you are signed in.
reviewed: 2026-12-26
covers:
  - seller:/sign-in
  - seller:/forgot-password
  - seller:/reset-password
  - seller:/second-factor/confirm-reset
  - seller:/account/profile
  - seller:/account/security
  - seller:/account/sessions
sources:
  - apps/seller/messages/en.json#security
  - apps/seller/messages/en.json#profile
  - apps/seller/messages/en.json#sessions
  - apps/seller/messages/en.json#identity.sign-in
---

Your account opens your store, your customers' orders and your money. This page shows how to sign in, how to protect the account, and what to do when you lose your phone or your password.

- <i class="i-user"></i> **Where:** open the account menu, your name at the top of the panel. It has **My profile**, **Signed-in devices** and **Security**.
- <i class="i-users"></i> **Who can use it:** everybody, for their own account.

## Sign in

1. Open the seller panel, and type your email address and password.
2. Tick **Keep me signed in on this device** only on a device that you do not share.
3. If two-step verification is on, enter the 6-digit code from your authenticator app.

A seller account and a customer account are separate, even with the same email address. Each has its own password.

If you forgot your password, select **Forgot password?** and type your email address. We send you a link. Open it and choose a new password.

## Turn on two-step verification

With two-step verification, a stolen password is not enough to get in. It is optional for signing in, but you need it to manage your team and to connect your bank account. Your store can also ask for a code for other steps, such as a price change. Turn it on at the start.

![The Security page. Two-step verification is off, with the button Turn on](../../../../assets/seller/security.webp)

1. Install an authenticator app on your phone, for example Google Authenticator or Microsoft Authenticator. It is free and shows a new 6-digit code every 30 seconds.
2. Open **Security** and select **Turn on**. Enter your password.
3. Scan the code on the screen with the app.
4. Type the 6 digits that the app shows and select **Verify**.
5. **Save your backup codes** on paper or in a password manager. Each one works once, for the day you do not have your phone.
6. You are signed out everywhere. Sign in again with your password and a code.

:::danger[Never give a code to anybody]
Mondapac never asks for your password, your 6-digit code or a backup code, not by phone, not by email and not in a chat.
:::

## You lost your phone

1. Sign in with your password.
2. Where you are asked for the code, select **Use a backup code instead**.
3. Open **Security** and select **Turn off**. You need a second, different backup code for this, because each one works once.
4. Select **Turn on** straight away and scan the new code with your new phone.

Before your store is approved you cannot turn it off yourself. Contact Mondapac support.

If you have no backup codes, contact Mondapac support. For the **owner of the store**, support can send an email with a link to **Turn off two-step sign-in**. The link works for 24 hours. The page behind it never asks for your password or a code. If you did not ask for this email yourself, do not press the button: tell us, and change your password. A **team member** asks support what to do.

## Change your name, password and language

Open **My profile**:

- <i class="i-user"></i> **Display name:** the name your team sees on notes and in the history.
- <i class="i-lock"></i> **Change password:** you are signed out on your other devices.
- <i class="i-clock"></i> **Time zone:** used for the times on this page. Lists and reports use the time zone of your store.
- <i class="i-globe"></i> **Language:** the language of the panel.

## See where you are signed in

Open **Signed-in devices**. It lists each browser and device with the time it was last active. If you do not know one, select **Sign out of all other devices** and change your password.

![The Signed-in devices page. This device first, then the others, each with the time of the sign-in and the last activity](../../../../assets/seller/sessions.webp)

## Example: a tablet is stolen

The tablet at Lena's counter is gone. It was signed in as the member "Counter".

1. Lena opens **Settings**, **Members** and selects **Sign out of all devices** for that member.
2. On another device, she sets a new password for it with **Forgot password?**.
3. The role **Order Fulfilment** does not show earnings or the bank account, but it does show orders. So she acts at once and tells Mondapac.

## If something goes wrong

| You see                                                | Why                                                      | What to do                                                                     |
| ------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| The code is refused right after you signed in          | Each code works once                                     | Wait until the app shows a new code                                            |
| The code is always refused                             | The clock of your phone is wrong                         | Set the time of the phone to automatic                                         |
| "Your session has ended."                              | You were signed out after some time, or from elsewhere   | Sign in again. If you did not expect it, look at **Signed-in devices**         |
| No email arrives after **Forgot password?**            | It is in another folder, or the address is not the one you use | Look in your spam folder, then try the address of your invitation        |
