---
title: Footer
description: Change the trust bar, the link columns and the bottom bar at the end of every page.
reviewed: 2026-12-30
sidebar:
  order: 9
covers:
  - admin:/content/footer
sources:
  - apps/admin/messages/en.json#content
  - apps/admin/src/content/footer/**
---

The footer stands at the end of every page of the buyer site. Here you change its texts and links.

- <i class="i-layout"></i> **Where:** in the menu of the admin panel, open **CMS**, then **Footer**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `storefront.footer.read`. To change the draft, it needs `storefront.footer.edit`. To publish, it needs `storefront.footer.publish`.

![The footer in the editor with its link columns](../../../../assets/admin/rest/footer.webp)

## The parts

| Part | What you set |
| --- | --- |
| **Trust bar** | Up to a few short promises with an icon, such as "GST included" |
| **Brand and contact** | The text about Mondapac, and whether the support email and the social icons show |
| **Link columns** | The columns with links |
| **Bottom bar** | The payment marks and the button **Back to top** |

Some things come from other pages: the logo from [Appearance](/admin/settings/storefront/#appearance), the email from [Support contact](/admin/settings/support-contact/), the networks from [Social media](/admin/settings/storefront/#social-media), and the line with the company name and ABN from [Business details](/admin/settings/business-details/). Terms, Privacy and Cookie settings always show.

## Change the footer

1. Change the texts and links. A link can go to a page, a category, a path on the site or an outside address.
2. Look at the preview, for **Desktop** and **Mobile**.
3. Select **Save draft**.
4. Select **Publish** and confirm.

Buyers see the new footer from then on. The texts go to [Translations](/admin/content/translations/), and buyers of another language see English until they are translated.

**Version history** keeps every published footer. Restore one into the draft and publish it. **Reset to default** in **More actions** makes the draft the first footer again.

## Example

Mondapac opens a help page about pickup. Sara adds the link "Pickup" to the column Help, selects **Save draft** and then **Publish**. The help page is still a draft, so the editor shows **Page not live** and buyers do not see the link. The next day the page is published, and the link appears by itself.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Another administrator changed the footer." | Two people edit it | Reload the page |
| "Use a valid value: a site path starts with / and an outside link starts with `https://`." | The address is not complete | Correct the address |
| **Waiting for a platform administrator to publish.** | Your role may edit but not publish | Ask an admin who may publish |
