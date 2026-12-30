---
title: blog
description: Posts, events, categories and tags of the blog, from Mondapac and from stores.
reviewed: 2026-12-30
covers:
  - module:blog
sources:
  - apps/api/src/modules/blog/domain/lifecycle.ts
  - apps/api/src/modules/blog/contracts/permissions.ts
---

`blog` keeps posts and events. Mondapac writes its own, and a store with blog access can write too. Every post of a store is checked by an admin.

## The states of a post

| State | Meaning |
| --- | --- |
| Draft | Being written |
| In review | Sent. The text is locked |
| Changes requested | The reviewer wrote what to change |
| Approved | Ready |
| Scheduled | Goes live at a time |
| Published | On the site |
| Unpublished | Taken off for now |
| Archived | Put away for good |

A live post can have a new draft beside it. The old text stays on the site until the new one is published.

## What talks to it

- The [admin panel](/api/reference/blog/admin/) under **CMS › Blog**, the [seller panel](/api/reference/blog/seller/) and the [site](/api/reference/blog/site/).
- It asks `catalog` and `sellers` for the products and stores that a post links to, and `certification` when a text is about a certificate.

A job that runs every minute publishes posts whose time has come.

## Example

A bakery writes "How we bake barbari" and links two breads. It sends the post. The check finds the word "halal" in the text and marks it for the reviewer, who asks for a change. The store writes it again, the reviewer approves, and the post is planned for Sunday. One bread is sold out by then. The post is live, and that card says so.

## When you change it

- The body is a list of known blocks, not HTML.
- A post keeps its old addresses. A new slug makes a redirect.
- The person who wrote a post does not approve it. A Market with only one admin can allow it, with a two-step code.
- The time of an event is in the event's own time zone.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A planned post is not live | The worker is down |
| A store cannot write | Its blog access on the seller's page, or its number of posts this month is used up |
