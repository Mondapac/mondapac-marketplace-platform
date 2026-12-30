---
title: Buyer sign-in
description: Choose the ways buyers can sign up and log in, such as email, Google and Facebook.
reviewed: 2026-12-30
covers:
  - admin:/settings/buyer-sign-in
sources:
  - apps/admin/messages/en.json#buyer-sign-in
  - apps/admin/src/buyer-sign-in/**
---

Buyers can always sign up and log in with their email. Here you add other ways.

- <i class="i-user"></i> **Where:** open **Settings**, then **Buyer sign-in** under **Buyer accounts**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `settings.sign-in-methods.view`. To change it, it needs `settings.sign-in-methods.manage` and a two-step code.

![The Buyer sign-in settings with email, Google and Facebook and their setup](../../../../assets/admin/rest/buyer-sign-in.webp)

| Method | How it works | Can it be off? |
| --- | --- | --- |
| **Email code or password** | A code comes by email, or the buyer uses a password | No |
| **Google** | The button "Continue with Google" | Yes |
| **Facebook** | The button "Continue with Facebook". The first time, the buyer also logs in with email, because Facebook gives us no email | Yes |

## Turn a method on

1. Add its key on [Connections](/admin/settings/connections/). **Open Google key** leads there.
2. Come back. The method shows **Ready**.
3. Turn it on, save, and enter your two-step code.

Buyers see a method only when it is on and its key is saved.

## Turn a method off

Buyers who are logged in stay logged in. Next time they log in with a code to their email. No account is lost.

## Example

Google has a fault, and buyers write that the button does not work. Tom turns **Google** off. The button leaves the site, and buyers use the email code. The next day he turns it on again.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **Not set up** | The key or the address for coming back is missing | Add the key. If it is there, ask the technical team |
| "We couldn't check the setup." | The server did not answer | Reload the page |
