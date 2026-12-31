---
title: Admins
description: Invite a colleague, change a role, reset two-step verification and turn an account off.
reviewed: 2026-12-31
covers:
  - admin:/settings/admins
sources:
  - apps/admin/messages/en.json#identity
  - apps/admin/app/(shell)/settings/admins/**
---

This list has everybody who can sign in to the admin panel, and their role. It also shows invitations that wait for an answer.

- <i class="i-users"></i> **Where:** open **Settings**, then **Admins** under **Team & access**.
- <i class="i-lock"></i> **Who can use it:** to see it, the role needs `identity.admin-account.view`. Inviting, turning off, resetting and giving a role are permissions of their own. Inviting, changing a role, reactivating and resetting ask for your two-step code. **Deactivating does not, so that you can act fast.**

![The Admins list with the role and the status of each person](../../../../assets/admin/rest/admins.webp)

## Invite a colleague

1. Select **Invite admin**.
2. Enter the email address of that person. Use an address that only they read.
3. Choose the role. Give the smallest [role](/admin/settings/roles/) that is enough for the work.
4. Select **Send invitation**.

The person gets an email with a link that works for 72 hours. They choose a password and set up two-step verification. Every admin account must have it.

If the role has protected permissions and **People** is reviewed under [Approval rules](/admin/settings/approval-rules/), the button says **Send for approval**. Then another admin approves the invitation in **System requests**, and nothing is sent before that.

An invitation that expired can be sent again with **Resend invitation**. **Cancel invitation…** makes the link stop working.

## Change a role

Open the **Actions** menu of the person, select **Change role** and choose the new one. It counts from the next thing they do. They stay signed in.

You can give only permissions that you hold yourself.

## Reset two-step verification

Do this when somebody lost the phone and has no backup codes.

1. **Make sure that it is really this person.** Call them on a number you already have. A message that asks for a reset is not enough.
2. Select **Reset two-step verification…**, type the name, confirm and enter your two-step code.
3. If the phone was stolen, ask them to change their password too.

They are signed out. At their next sign-in they get an email with a link to set it up again.

## Turn an account off

Select **Deactivate account…** and confirm. Nothing else is asked, so check the row first. The person is signed out at once and cannot sign in. Do this on the last working day of a colleague, not later. If you suspect misuse or a stolen account, do it at once and ask questions afterwards. Tell the technical team which shared keys the person knew. **Reactivate account** opens it again. While **People** is reviewed, another admin looks at that change.

At least one Platform Administrator must remain. You cannot do any of these steps on your own account.

## See what a person did

If your role may open the [audit log](/admin/audit-logs/activity/), select **Audit log** in the actions of the row. It lists everything that person did, over all time.

## Example

Nadia starts on Monday and reviews certificates. On Friday, Omid invites her with the role **Certification reviewer**. On Monday she sets up her account. Two weeks later she also answers customers. Omid makes a custom role with both, and gives it to her with **Change role**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "That address can't be invited." | It cannot be used for an admin account | Look at the list, or use another address |
| "This person already has an invitation." | One is still open | Select **Resend invitation** in the row |
| "This person has permissions you don't have." | You cannot change somebody who may do more than you | Ask a Platform Administrator |
| "At least one Platform Administrator must remain." | It is the last one | Give another person this role first |
