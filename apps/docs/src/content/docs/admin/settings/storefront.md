---
title: Appearance, SEO, social media and site search
description: Set the logo and colours of the buyer site, how search engines show it, and its search words.
reviewed: 2026-12-30
covers:
  - admin:/settings/storefront
  - admin:/settings/storefront/appearance
  - admin:/settings/storefront/listings
  - admin:/settings/storefront/seo
  - admin:/settings/storefront/social-media
  - admin:/settings/storefront/site-search
sources:
  - apps/admin/messages/en.json#appearance-settings
  - apps/admin/messages/en.json#storefront-listing-settings
  - apps/admin/messages/en.json#seo-settings
  - apps/admin/messages/en.json#social-media-settings
  - apps/admin/messages/en.json#site-search-settings
---

The group **Storefront** holds the pages about the buyer site as a whole. What stands on each page of the site, you change under [CMS](/admin/content/pages/).

- <i class="i-store"></i> **Where:** open **Settings** and look at the group **Storefront**.
- <i class="i-users"></i> **Who can use it:** each page has its own permissions, see [Who can do what](#who-can-do-what).

None of these pages has a draft. **What you save is on the site within about a minute.**

## Appearance

![The Appearance page with the palettes of the shop](../../../../assets/admin/rest/appearance.webp)

- **Logo:** the main logo, a small mark for phones, and a footer logo if you want another one. A transparent PNG works best.
- **Colours:** choose the **Shop palette** and which palettes a buyer may choose. To make your own, duplicate a built-in one. The page saves a palette only when its text is easy to read.
- **Fonts** and **Shape:** the fonts of each language, the corners and the text size.
- **Store header:** whether guests can choose a language, and which ones. A new site shows the languages it starts with.

**Live preview** shows the look before you save.

### Product listings

Under **Product listings** you choose how a list brings more products: **Numbered pages**, a **Load more button**, or **Automatic on scroll**. It counts for categories, search, brands, shops and offers.

## SEO

![The SEO page with the site name and the description](../../../../assets/admin/rest/seo.webp)

1. Under **Search appearance**, enter the site name, the title template and the default description. Choose a picture for shared links.
2. Look at **Previews**. Search engines may still choose their own text.
3. Under **Page types**, change the title and description of each kind of page. Leave a field empty to use the built-in text.
4. Under **Verification & analytics**, paste the codes of Google and Bing.
5. Save. If you changed a contact or a code, the page asks for your two-step code.

**Let search engines list the site** is a switch of its own. Before you turn it on, the page asks you to tick four checks, for example that the catalogue has real products. It then asks for your two-step code. On sample data it cannot be turned on.

**History** keeps the versions. **Restore** makes an old one the newest.

## Social media

Turn a network on and paste its link. The footer shows a network only when it is on and has a link. The link must start with `https://` and stand on the network's own address.

## Site search

**Popular searches** are the words and categories that the search offers before a buyer types, and when nothing is found. Add a word or a category and drag them into order. A category without products stays in your list, but buyers do not see it.

## Who can do what

| Page | To see it | To change it |
| --- | --- | --- |
| Appearance | `storefront.appearance.view` | `storefront.appearance.manage` |
| Product listings | `settings.storefront-listing.view` | `settings.storefront-listing.manage` |
| SEO | `storefront.seo.view` | `storefront.seo.edit` or `storefront.seo.manage` |
| Social media | `settings.social-media.view` | `settings.social-media.manage` |
| Site search | `storefront.search-settings.view` | `storefront.search-settings.manage` |

For SEO, `storefront.seo.edit` is for names, titles, descriptions, the share picture, the site icon, seller pages and page types. The search engine switch, the contact and the codes need `storefront.seo.manage` and a two-step code.

## Example

Ramadan begins. Sara opens **Site search** and adds the words "dates", "samosa" and the category Drinks on top of **Popular searches**. She saves. A minute later a buyer opens the search, sees "dates", and selects it without typing.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Too weak" beside a colour | The text would be hard to read | Choose a darker or lighter colour |
| "On, but no link yet: the footer hides it until you add one." | A network has no link | Paste the link |
| "This environment keeps every page out of search engines whatever the switch says." | This is not the live site | Nothing. It is right for a test site |
| "Someone changed these settings." | Another admin saved first | Reload the page |
