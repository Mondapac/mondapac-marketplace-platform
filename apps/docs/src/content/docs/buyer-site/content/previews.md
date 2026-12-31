---
title: Previews
description: Look at a page, a post, a popup or a language on the real site before buyers see it.
reviewed: 2026-12-31
sidebar:
  order: 3
covers:
  - web:/page-preview
  - web:/blog-preview
  - web:/popup-preview
sources:
  - apps/web/src/page-preview/**
  - apps/web/src/blog-preview/**
  - apps/web/src/popup/**
  - apps/web/src/i18n/preview-bar.tsx
  - apps/web/messages/en.json#page-preview
  - apps/web/messages/en.json#blog-preview
  - apps/web/messages/en.json#popup-preview
---

A preview shows the real buyer site with something that is not published yet. The admin panel opens it with **Preview**. A strip on the page says what you are looking at.

- <i class="i-monitor"></i> **Where:** the button **Preview** in the editor of a page, a slider, a post or a popup, and **Preview on site** on the page of a language.
- <i class="i-users"></i> **Who can use it:** admins who may read that content. Buyers have no button for it.

| Preview | How long the link works | Can it be opened twice? |
| --- | --- | --- |
| Page or slider | 15 minutes | No. Ask for a new one |
| Post of the blog | 15 minutes | No |
| Popup | 10 minutes | No |
| Language | One hour, for the whole site in your browser | Select **Exit preview** in the bar to stop |

## Good to know

- **Never send the link to anybody.** It works once, for whoever opens it first, while you are logged in to the admin panel. If you log out, it stops.
- Links on a previewed page open the normal site. Only a language stays with you.
- The strip tells you what buyers will not see, for example a showcase that is still a draft.
- The preview of a popup shows it also when popups are off. The preview of the sign-up form sends no email.
- Some system pages, for example the page of a category, have no preview yet.

## Example

Aisha writes a post and selects **Preview**. She reads it, goes for lunch and loads the page again. It says "This preview has ended". Nothing is lost: she goes back to the editor and selects **Preview** again.
