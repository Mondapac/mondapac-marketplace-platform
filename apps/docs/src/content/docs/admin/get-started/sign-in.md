---
title: Sign in to the admin panel
description: Accept your invitation, set up two-step verification, sign in, and get back in when something is lost.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/sign-in
  - admin:/accept-invitation
  - admin:/second-factor/enrol
  - admin:/forgot-password
  - admin:/reset-password
sources:
  - apps/admin/messages/en.json#identity.accept
  - apps/admin/messages/en.json#identity.sign-in
  - apps/admin/messages/en.json#identity.two-step
  - apps/admin/messages/en.json#identity.enrol
---

Every admin has an account of their own: an email address, a password, and a 6-digit code from an app on the phone. The code is called **two-step verification**. An admin account cannot work without it.

- <i class="i-layout"></i> **Where:** the address of the admin panel. Ask the admin who invited you if you do not have it.
- <i class="i-users"></i> **Who can use it:** everybody who was invited as an admin. Nobody can create an admin account alone.

![The sign-in page of the admin panel, with fields for the email address and the password](../../../../assets/admin/daily/sign-in.webp)

## The first time: accept your invitation

You need an authenticator app on your phone. Any app that makes 6-digit codes is fine.

1. Open the invitation email and select the link. It works for a limited time and only once.
2. Under **Your details**, type your name as the team should see it, choose a password, and select **Continue**.
3. Under **Set up two-step verification**, scan the square code with your authenticator app. If you cannot scan it, type the **Setup key** into the app.
4. Type the 6-digit code the app shows.
5. Under **Save your backup codes**, select **Copy**, **Download** or **Print**. Keep the codes somewhere safe, but not on the same phone.
6. Tick **I've saved these codes** and select **Continue to sign in**.

:::caution[The backup codes are shown once]
You cannot see them again after you leave the page. Each code works one time, and it is your way in when you lose your phone.
:::

## Sign in

1. Type your email address and password, and select **Sign in**.
2. Open your authenticator app and type the code for Mondapac.

The panel asks for a code again later, before some steps: for example before a payout is approved, or before a customer's data is exported. The window is called **Confirm it is you**. A code works once, so just after you signed in, wait until the app shows a new one.

## You forgot your password

1. On the sign-in page, select **Forgot password?**
2. Type your email address and select **Send reset link**.
3. Open the email, select the link and choose a new password.

A new password signs you out on every device. Two-step verification stays as it was.

## You lost your phone

- <i class="i-key"></i> **You have a backup code:** at the code step, select **Use a backup code instead**. Then move your codes to the new phone: see [Your account](/admin/get-started/your-account/#move-your-codes-to-a-new-phone).
- <i class="i-users"></i> **You have no backup code:** ask another admin, one who manages admin accounts, to reset your two-step verification. Ask in person or on a video call. The next time you sign in, you get an email with a link to set it up again.

:::caution[If a colleague asks you for a reset]
See or call the person first, on a number you already know. Never do it because of an email or a chat message alone. The reset works at once and signs the colleague out everywhere.
:::

## Example

Dana is invited as **Catalogue moderator**. She opens the email, writes "Dana", chooses a short sentence as her password, scans the code and prints the backup codes and locks them away at home. A month later her phone breaks. She signs in with a backup code, sets up the app on the new phone, and is back at work without help.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "This invitation can't be used" | It is too old, already used, or cancelled | Ask the admin who invited you to send a new one |
| "Email or password is incorrect. Check both and try again." | One of the two is wrong. The panel does not say which one | Try again, or select **Forgot password?** |
| "That code didn't work. Enter the newest code from your app." | The code has changed, or the clock of the phone is wrong | Set the phone's clock to automatic, wait for the next code and type it |
| "Too many wrong codes." | Codes were typed wrong too often | Do what the message says: sign in again, or reset your password |
| "This admin account has been deactivated." | Another admin switched your account off | Ask your admin if you think this is a mistake |
| "Your session has ended. Sign in again to continue." | You were away for long, or your account was changed | Sign in again. What you had already saved is kept |
