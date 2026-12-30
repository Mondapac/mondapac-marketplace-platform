---
title: The Settings page
description: Find a setting, see who may change it, and know what happens when you save.
reviewed: 2026-12-30
sidebar:
  order: 1
covers:
  - admin:/settings
sources:
  - apps/admin/messages/en.json#settings
  - apps/admin/src/settings/settings-nav.ts
---

Every setting of the Market stands on one page, in groups such as **Orders**, **Money** and **Team & access**. Each setting has its own page behind it.

- <i class="i-sliders"></i> **Where:** in the menu of the admin panel, open **Settings** at the bottom.
- <i class="i-users"></i> **Who can use it:** you see only the settings that your role may view. **View only** means that you may look but not change.

![The Settings page with its groups and the search field](../../../../assets/admin/rest/settings.webp)

## Find a setting

Type a word in the search field, such as "refund" or "ABN". The search also knows other words for a setting.

## What happens when you save

| What you may see | What it means |
| --- | --- |
| A bar at the bottom with **Save changes** | Your change is not saved yet. **Discard** takes it back |
| A question for your two-step code | The change is sensitive. Enter the code of your authenticator app |
| A field for a reason | The reason is kept with the change. Other admins read it |
| A start date | The change starts later, for example because sellers get a notice first |
| "Someone else saved these settings" | Another admin was first. Compare, then save again |

Most pages have a **History**. It says who changed what and when. Every change is also kept in the audit log.

A second admin looks at some changes. Most of them go live at once and can be put back. A few wait for the approval. You choose the areas on [Approval rules](/admin/settings/approval-rules/).

## The groups

| Group | Pages |
| --- | --- |
| **General** | [Support contact](/admin/settings/support-contact/), [Service areas](/admin/settings/service-areas/), [Languages](/admin/settings/languages/), [List paging](/admin/settings/list-paging/), [Business details](/admin/settings/business-details/) |
| **Sellers** | [Seller sign-up](/admin/settings/seller-sign-up/) |
| **Orders** | [Order acceptance](/admin/settings/order-acceptance/), [Payment time limit](/admin/settings/payment-time-limit/), [Order alerts](/admin/settings/alert-sounds/) |
| **Delivery** | [Delivery rules](/admin/settings/delivery-rules/), [Delivery fleets](/admin/settings/delivery-fleets/) |
| **Catalogue** | [Offer review and emergency stop](/admin/settings/offer-review/), [Buyer reviews](/admin/settings/buyer-reviews/), [Blocked words](/admin/settings/blocked-words/), [Photo studio](/admin/settings/photo-studio/) |
| **Food & diet** | [Food data](/admin/settings/food-data/) |
| **Storefront** | [Appearance, SEO, social media and site search](/admin/settings/storefront/), [Mega menu](/admin/content/mega-menus/) |
| **Buyer accounts** | [Buyer sign-in](/admin/settings/buyer-sign-in/) |
| **Money** | [Commission and payouts](/admin/settings/commission-and-payouts/), [Customer wallet](/admin/settings/customer-wallet/), [Seller refund limits](/admin/settings/refund-limits/) |
| **Law & tax** | [Tax settings](/admin/settings/tax-settings/), [Tax rates](/admin/settings/tax-rates/), [Rules](/admin/settings/law-and-tax-rules/), [Adviser answers](/admin/settings/adviser-answers/) |
| **Marketing** | [Promotion rules](/admin/settings/promotion-rules/), [Free delivery by area](/admin/settings/free-delivery/) |
| **Messages** | [Emails](/admin/settings/emails/) |
| **AI** | [Shopping assistant](/admin/settings/shopping-assistant/), [Seller assistant](/admin/settings/seller-assistant/), [Write with AI](/admin/settings/ai-gateway/#write-with-ai), [AI Gateway](/admin/settings/ai-gateway/), [AI Models](/admin/settings/ai-models/) |
| **Integrations** | [Connections](/admin/settings/connections/), [Email sending](/admin/settings/email-sending/) |
| **Privacy & data** | [Account deletion](/admin/settings/account-deletion/), [Order address retention](/admin/settings/order-address-retention/) |
| **Team & access** | [Admins](/admin/settings/admins/), [Roles & permissions](/admin/settings/roles/), [Approval rules](/admin/settings/approval-rules/), [Admin alerts](/admin/settings/alert-sounds/) |

## Example

Sara wants to change the address that customers write to. She opens **Settings**, types "support", and selects **Support contact**. She changes the address and selects **Save changes**. The history shows her name and the time.
