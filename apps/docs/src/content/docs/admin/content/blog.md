---
title: Blog
description: Write a post, send it for review, publish it now or later, and take it off the site.
reviewed: 2026-12-30
sidebar:
  order: 10
covers:
  - admin:/content/blog
  - admin:/content/blog/new
  - admin:/content/blog/[postId]
  - admin:/content/blog/[postId]/review
sources:
  - apps/admin/messages/en.json#blog
  - apps/admin/src/blog/**
---

The blog holds recipes, stories about products and brands, events and news. One person writes a post, and another person reads it before buyers do.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **CMS**, then **Blog**.
- <i class="i-users"></i> **Who can use it:** see [Who can do what](#who-can-do-what).

![The Blog list with the status, type and author of each post](../../../../assets/admin/rest/blog.webp)

## Write a post

1. Select **New post** and choose the type: **Product**, **Brand**, **Event** or **News**. The type cannot change later.
2. Under **Start from**, choose an outline such as **Recipe**, or **Blank**. Enter the title and select **Create draft**.
3. On the tab **Write**, type the text. Type `/` to add a block: a heading, a list, a quote, a tip, an image, product cards or a seller card.
4. On the tab **Post**, add the excerpt, the category, the tags and a cover image with its description. An event also needs its date and place.
5. On the tab **SEO**, check how the post looks in a search.
6. Under **Links**, choose the products and brands it is about. The post then also shows on their pages.
7. Look at **Before review**. It lists what is still missing.
8. Select **Send for review**.

![The editor of a post with its blocks on the left and the settings of the post on the right](../../../../assets/admin/rest/blog-post.webp)

The draft is saved while you type. The price and stock on a product card are read when a buyer opens the post, so do not write them in the text.

## Review a post

1. Open the view **Needs my review** and select **Review and publish**.
2. Read the changes since the live version and the checks.
3. Select **Approve**. Or select **Request changes** and write what to change. The author reads this note.

You cannot approve a version that you wrote or sent.

## Publish it

An approved post is not on the site yet. In the card **Publishing**:

- **Publish now** puts it on the site at once. It may ask for your two-step code.
- **Schedule** sets a time on the clock of the Market.
- **Feature on the blog home** gives it the first place. Only one post has it.
- **Change address** gives it a new address. The old one leads to the new one.

A published post stays live while a new version of it is written and reviewed.

## Take it off the site

- **Take off the site** needs a reason. The address then says that the post is gone. **Put back on the site** brings the same version back without a new review.
- **Archive** takes the post off the site at once. Its address then says that the post is gone, and you can no longer change it.
- For an event that moves or is cancelled, change **Event status** instead. It shows on the live post at once, without a review.

## Who can do what

| To do this | The role needs |
| --- | --- |
| Read posts in the panel | `blog.post.read` |
| Write and send for review | `blog.post.edit` |
| Upload images | `blog.media.edit` |
| Approve or send back | `blog.post.review` |
| Publish, schedule, put back on the site, feature, change the address, archive | `blog.post.publish` |
| Take off the site | `blog.post.pause` |
| Change categories and tags | `blog.taxonomy.edit` |

## Example

Aisha chooses the type **Product** and the outline **Recipe**, and writes "Lentil soup for a cold evening". She adds three product cards and sends it. Omid sees in the review that the description of one photo is wrong. He selects **Request changes** and writes "The second photo shows lentils, not rice". Aisha corrects it and sends it again. Omid approves it and schedules it for Friday, 08:00.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Changed in another tab or by someone else" | Two people write the same post | Choose **Reload their version** or **Keep mine as a new draft** |
| "Offline · Saved in this browser" | There is no connection | Go on. When the connection is back, the text is saved |
| "The checks found problems that must be fixed before review." | Something needed is missing | Open the list and select **Go to it** |
| "Links outside Mondapac are not allowed." | The text links to another site | Remove the link |
| "You wrote or sent this version, so you cannot approve it." | A second person must read it | Ask another reviewer |
