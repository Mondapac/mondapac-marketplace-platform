---
title: Roles and permissions
description: See what each role can do, make a role of your own, and change or delete it.
reviewed: 2026-12-30
covers:
  - admin:/settings/roles
  - admin:/settings/roles/new
  - admin:/settings/roles/[roleId]
sources:
  - apps/admin/messages/en.json#identity
  - apps/admin/app/(shell)/settings/roles/**
---

A role is a list of permissions with a name. Each admin has one role. A person sees only the menus and buttons that the role allows.

- <i class="i-lock"></i> **Where:** open **Settings**, then **Roles & permissions** under **Team & access**.
- <i class="i-users"></i> **Who can use it:** to see the roles, the role needs `identity.platform-role.view`. Making and changing roles are permissions of their own, and ask for a two-step code.

![The roles of the panel with their permissions and members](../../../../assets/admin/rest/roles.webp)

## The three kinds

| Kind | What you can do with it |
| --- | --- |
| **System** | The Platform Administrator. It always has every permission and cannot be changed |
| **Default** | Ready roles from Mondapac, such as **Finance** or **Viewer**. You can look at them and duplicate them |
| **Custom** | Your own roles. You can change and delete them |

## Make a role

1. Select **New role**, or open a role that is nearly right and select **Duplicate role**.
2. Enter a name that says the work, such as "Blog editor".
3. Tick the permissions. Each page of this guide names the permission that its steps need.
4. Select **Create role** and enter your two-step code.

A permission marked **Protected** can be given only by a Platform Administrator. You cannot give a permission that you do not hold.

**A permission to view and a permission to change are two different things.** Tick the one to view as well, or the person does not find the page.

Then give the role to a person on [Admins](/admin/settings/admins/).

## Change or delete a role

When you save a change, everybody with this role has it at once. Look at **Members** first.

A role that somebody still holds cannot be deleted. Give those people another role first. While **People** is reviewed under [Approval rules](/admin/settings/approval-rules/), another admin looks at a new or changed role afterwards. A deletion waits until another admin approves it in **System requests**.

## Example

Aisha writes the blog but must not publish. Omid makes the role "Blog writer" with `blog.post.read`, `blog.post.edit` and `blog.media.edit`. Aisha sees **Blog** in the menu, writes and sends for review. She does not see **Publish now**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Someone still has this role." | It cannot be deleted while people hold it | Give them another role, then delete it |
| "Another custom role already has this name." | Each name is used once | Choose another name |
| "Someone saved this role first" | Two admins changed it | Select **Show what changed**, then save again |
| A colleague does not see a page | The role has no permission to view it | Add the permission that the guide names on that page |
