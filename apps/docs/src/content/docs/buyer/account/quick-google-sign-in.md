---
title: Quick sign-in with Google
description: Log in, or make an account, with one press in a small Google window while you shop.
reviewed: 2026-12-27
offByDefault:
  switch: Quick sign-in with Google (Google One Tap)
  where: the topic Quick sign-in with Google in Settings, Adviser answers
  before:
    - A new release takes the topic off hold, once the Google client is pinned
    - The release with this feature runs on every server of the buyer site
    - Google's keys are set, and https://www.mondapac.com.au is under Authorized JavaScript origins
    - The lawyer has approved the Privacy policy and the Cookie policy with this feature in them
    - The PCI adviser has confirmed SAQ A with Google's script on shop pages, and the script is in the script inventory
    - A trial with a real Google account went well, and the name and the time of Google's cookie are confirmed
sources:
  - apps/web/messages/en.json#account.auth.one-tap
  - apps/web/messages/en.json#cookies.google
  - apps/web/src/one-tap/**
  - config/markets/AU.json#identity.socialSignIn.google
---

If you are logged in to Google in your browser, a small Google window can offer to log you in to Mondapac. You type no email, code or password.

- <i class="i-layout"></i> **Where:** on shop pages, such as the home page, a category, a product or a store. Never in the cart, at checkout or in your account.
- <i class="i-users"></i> **Who sees it:** guests who are logged in to Google and agreed to **Quick sign-in with Google** in the cookie choice.

## Turn it on or off

1. Select **Cookies** at the bottom of a page.
2. Turn **Quick sign-in with Google** on or off.
3. Select **Save my choice**.

**Accept all** in the cookie bar turns it on too. It is off until you agree, because Google learns that you visit Mondapac as soon as its script loads, even if no window shows or you do not use it. When you turn it off, the page loads again without Google, and the cookie of Google's window is deleted.

If your browser is set to tell sites not to share your data (Global Privacy Control), the window never shows and we do not ask about it.

## Log in with the window

The window opens once in a visit, from the second page on, when nothing else is open. Choose your Google account in it. What happens next depends on your account:

| You | What happens |
| --- | --- |
| Logged in with Google here before | You are logged in at once. Your cart stays |
| Have no account with us | We show the address and ask first. Select **Create account** to make the account, or **Not now**. There is no account before you select **Create account** |
| Have an account with this address, but never connected Google | Select **Log in** and log in once with an emailed code or your password. Then open **Your account** and select **Connect Google** |

If you shop in two tabs, the window shows only in the tab that opened it last.

You can close Google's window. You can still log in with **Log in** at the top of the page.

## Example

Sara opens the site, selects **Accept all** and looks at two kinds of bread. On the second page Google's window says that she can continue as sara@example.com. She selects it. She is new, so Mondapac asks: "Create your account?" She selects **Create account** and is logged in, on the same page, with her cart.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| No Google window | You are not logged in to Google, closed the window before, or your browser or an ad blocker stops it | Select **Log in** at the top of the page |
| "That took too long" | More than ten minutes passed | Select **Log in another way** |
| "This account is not available" | The account is closed or blocked | Contact support |
| "Something went wrong between Google and us" | Google's answer did not reach us, or could not be checked | Select **Log in another way** |
