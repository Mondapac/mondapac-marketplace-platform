---
title: Team and roles
description: Invite people to your store and give each one the right access.
reviewed: 2026-12-26
covers:
  - seller:/settings/team
  - seller:/accept-invitation
sources:
  - apps/seller/messages/en.json#identity.team
  - apps/seller/messages/en.json#identity.accept
  - apps/api/src/modules/identity/infrastructure/seed/seller-roles.seed.ts
---

Give everybody who works in your store their own sign-in. You then see who did what, and you can stop one person's access without changing anything for the others. Never share your own password.

- <i class="i-users"></i> **Where:** in the menu, select **Settings**, then **Members**.
- <i class="i-users"></i> **Who can use it:** the owner of the store (role **Seller Owner**). A **Store Manager** can look at the list, but not change it.

![The Members page. The people of the team with their role and status, and an invitation that is still open](../../../../assets/seller/team.webp)

## Choose a role

| Role                                                            | For                                  | What they can do                                                                                             |
| --------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| <i class="i-key"></i> **Seller Owner**                          | You                                  | Everything. Only this role can reject orders, give refunds, change the bank account and manage the team      |
| <i class="i-briefcase"></i> **Store Manager**                   | The person who runs the day          | Orders, products, prices, stock, discounts, reviews, customers, store profile and certificates               |
| <i class="i-package"></i> **Order Fulfilment**                  | Packers and the tablet at the counter | See, accept and prepare orders, and hand them over                                                          |
| <i class="i-store"></i> **Catalogue and Stock**                 | The person who keeps the shelves     | Products, prices and stock                                                                                   |
| <i class="i-help"></i> **Customer Service**                     | The person who answers reviews      | See orders and products, write notes, answer reviews                                                        |
| <i class="i-receipt"></i> **Bookkeeper**                        | Your accountant                       | See earnings and orders, and download reports                                                               |

Give the smallest role that is enough. A packer does not need to see your earnings.

## Invite somebody

1. Select **Invite team member**.
2. Type their email address and choose the role.
3. Select **Send invitation**. You are asked for the code from your authenticator app.

They get an email with a link that works for a few days. On the page behind the link, **Accept your invitation**, they type their name and choose a password. After that they can sign in.

Until then the person is shown as **Invited**. From the **⋯** menu you can select **Resend invitation** or **Cancel invitation…**.

## Change or end somebody's access

Open the **⋯** menu of the person:

- <i class="i-key"></i> **Change role** applies from their next action.
- <i class="i-log-out"></i> **Sign out of all devices** is for a lost phone or tablet. They can sign in again.
- <i class="i-trash"></i> **Remove from team…** signs them out at once. They can no longer open your store. To bring them back, send an invitation to an email address that has no seller account yet.

These steps ask for the code from your authenticator app. **Sign out of all devices** does not, so you can use it at once.

:::tip[On somebody's last day]
Remove them from the team on the same day. If they knew a shared code or password, change it too.
:::

## Update team access

If the page shows **Update team access**, the ready-made roles have learned new tasks, for example changing prices. Your team keeps the old access until you confirm.

1. Select **Review update** and read what each role can do from now on.
2. Select **Update access**, or **Not now**.

You cannot undo the update. To give one person less access, change their role.

## Example: a new packer

Lena hires Sam for the afternoons. She invites Sam with the role **Order Fulfilment**. Sam signs in, sees **Orders** and **Today's tasks**, and nothing about money. Three months later Sam also keeps the shelves. Lena changes the role, and Sam does not have to sign in again.

## If something goes wrong

| You see                                               | Why                                            | What to do                                                          |
| ----------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------- |
| "This invitation can't be used"                       | The link is old, was used or cancelled, or the email address already has a seller account| Ask the owner of the store to send a new one                        |
| "This person already has an invitation."              | You invited them before                        | Find them in the list and select **Resend invitation**              |
| "At least one Seller Owner must remain."              | The owner cannot be removed or changed here | Contact Mondapac if the store gets a new owner |
| "Your team has reached its limit."                    | Your store can have a limited number of people | Remove somebody, or cancel an old invitation                        |
| Somebody says "Your role cannot do this."             | Their role does not include that task          | Give them another role if they need it every day                    |
