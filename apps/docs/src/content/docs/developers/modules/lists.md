---
title: lists
description: Saved filters and column choices of the long lists in both panels.
reviewed: 2026-12-30
covers:
  - module:lists
sources:
  - apps/api/src/modules/lists/contracts/list-definition.ts
  - apps/api/src/modules/lists/contracts/saved-list-payload.ts
---

Every long list lets a person save a filter and choose columns. `lists` keeps both, for all lists at once. It does not know what is in a list, and it imports no module that owns a list.

## Main ideas

- <i class="i-key"></i> **List key.** `admin.ordering.orders`: the panel, the module and the list.
- <i class="i-star"></i> **Saved filter.** A name with tab, search, filters, sort and columns. It is for one person, or shared with everybody who can see the list. Sharing has a permission of its own.
- <i class="i-columns"></i> **Column choice.** Which columns, in which order, for one person.

## How it works

The module that owns the list registers a **definition**: the key, the permission to see it, the permission to share, and a function that checks what is saved. `lists` does the rest, with [admin](/api/reference/lists/admin/) and [seller](/api/reference/lists/seller/) addresses.

A saved filter is only a choice on the screen. Opening it runs the list as usual, with the rights of the person who opens it. So a shared filter never shows more than somebody may see.

## Example

An admin filters **Orders** by "ready since yesterday", saves it as "Late pickups" and shares it. A colleague sees it in the views bar. Later the filter "ready since" gets a new form in the code. The check of the module reads the old saved form and turns it into the new one, or leaves the unknown part out.

## When you change it

- For a new list, register a definition and use the shared parts of the panel, see [Lists](/developers/apps/lists/).
- When you rename a filter, keep reading the old name. People have saved it.
- Never save what a person typed about a customer, unless the filter needs it.

## If something goes wrong

| You see | Look at |
| --- | --- |
| Saving answers `validation.failed` | The check of the module does not know a field. The answer names it |
| **Share** is missing | The permission to share |
