---
title: Create an account and log in
description: Use a code from an email, a password, Google or Facebook, and get back in when you forgot your password.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - web:/account
  - web:/account/confirm-email
  - web:/account/reset-password
sources:
  - apps/web/messages/en.json#account.auth
  - apps/web/messages/en.json#account.you
  - apps/web/src/account/email-code-sign-in.tsx
  - apps/web/src/account/auth-forms.tsx
  - apps/web/src/account/overview.tsx
---

You can look around and fill a cart without an account. You need one to pay, to follow an order and to save addresses. There is no password to invent: an email address is enough.

- <i class="i-user"></i> **Where:** select **Log in** at the top of any page. On a phone, select **Account** in the bar at the bottom.
- <i class="i-users"></i> **Who can use it:** everyone. An account for selling is separate, with its own email and password.

![The page Log in or create account, with a field for the email and the button Continue](../../../../assets/buyer/log-in.webp)

## Log in or create an account with a code

The steps are the same for both. You find out on the way whether you already have an account.

1. Type your email address and select **Continue**.
2. Open the email we sent and type its 6-digit code. The code works for a few minutes, and only in the browser where you asked for it.
3. If you are new, you see **Welcome to Mondapac**. Add your first name if you like. Tick **Email me offers and news** only if you want those emails.
4. Select **Create account**.

You are logged in, on the page where you were. Items you put in the cart before are still there.

:::caution[Never give the code to anybody]
Mondapac does not ask for your code by phone, message or email. A person who has it can open your account. Did you get a code or a link that you did not ask for? Do not use it and do not pass it on. Type your password only on the Mondapac site.
:::

## Other ways to log in

- <i class="i-key"></i> **Password:** select **Use password instead**. You need a password on your account for this. To add one, open **Settings**, see [Settings and privacy](/buyer/account/settings/).
- <i class="i-globe"></i> **Google or Facebook:** select **Continue with Google** or **Continue with Facebook**, when you see the button. If you already have an account with the same email, log in once with a code first. Then select **Connect Google**, and next time one press is enough.

## Choose a new password

1. Select **Use password instead**, then **Forgot password?**
2. Type your email and select **Send reset link**.
3. Open the link within 1 hour and type the new password. A few unrelated words in a row work well.
4. Select **Save new password**.

For your safety you are then logged out on every device. Log in again with the new password.

## Your account page

After you log in, **Account** shows where you are with everything: your latest orders, **Buy again**, the stores you follow and shortcuts to the other pages. On a computer the menu stands on the left. Select **Log out** there when you use a computer that is not yours.

![The account page with the name, shortcuts and the latest orders](../../../../assets/buyer/account.webp)

## Example

Sara has two loaves in her cart and selects **Checkout**. She has no account, so she types sara@example.com and gets a code. She enters it, adds her first name and selects **Create account**. She is back at checkout, and the two loaves are still in the order.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| No email | It is in the spam folder, the address has a mistake, or you asked many times in one hour | Look in the spam folder. Select **Change email** to check the address, or wait and ask again |
| "That code is not right." | A digit is wrong, or it is an older code | Use the code of the newest email. An earlier code stops working |
| "This code has expired." | More than a few minutes passed | Select **Send a new code** |
| **Log in another way** | Too many wrong codes. Codes are off for this email for some hours | Use your password, or select **Reset your password** to choose one |
| "This link cannot be used" | The link is old, was used, or a newer one replaced it | Type your email and ask for a new link |
| "This account is not available." | The account is closed or blocked | Contact support |
