---
title: How to write a documentation page
description: The rules every page follows, with an example you can copy.
reviewed: 2026-12-31
sources:
  - apps/docs/src/page-fields.mjs
  - apps/docs/src/nav/index.mjs
  - apps/docs/src/nav/pages-in.mjs
---

A good page lets somebody finish one task without asking anybody. Write for a person who has never seen the screen.

## The rules

1. **One page, one task.** "Answer a new order", not "Everything about orders".
2. **Say first what it is for**, where to open it, and who can use it.
3. **Give steps that can be done.** Each step has one action and uses the exact words of the button: "Select **Mark ready**".
4. **Say what happens after a step**: what changes on the screen, who gets a message, whether money moves, and whether it can be undone.
5. **Give an example with real-looking names and numbers** when a rule, a price, a date or a status could be read in two ways.
6. **End with "If something goes wrong"** when the reader can meet an error: what they see, why, and what to do.
7. **Plain English.** Short sentences, no word the reader has to look up. New words go in [Words we use](/words/).
8. **Check every sentence against the platform of today.** The code and the screen decide, not an older document.
9. **Explain every feature, also one that is switched off.** Mark it with `offByDefault`.
10. **Never write** a password, a key, the name or the address of a real person, a security weakness, or the exact limits that stop fraud.

## A page to copy

Create the file in the folder of its guide, for example `apps/docs/src/content/docs/seller/sales/packing-slips.md`:

```md
---
title: Packing slips
description: Print a slip for each order and put it in the parcel.
reviewed: 2026-12-26
covers:
  - seller:/orders/packing-slips
sources:
  - apps/seller/messages/en.json#orders.slip
---

A packing slip lists what is in the parcel. (What it is for.)

- <i class="i-layout"></i> **Where:** ...
- <i class="i-users"></i> **Who can use it:** ...

## Print a slip

1. ...

## Example

...

## If something goes wrong

...
```

In the admin and buyer guides the menu finds the page by its folder, for example `admin/accounting/`, in the order of the file names. To put a page first, write `sidebar:` with `order: 1` at its top. In the other guides, and for a new folder, add a line in `apps/docs/src/nav/`. Restart `pnpm dev:docs` to see a new page in the menu. Then remove what it covers from `apps/docs/pending/`.

## The fields at the top

| Field | Meaning |
| --- | --- |
| `title`, `description` | The name of the page, and one sentence that also shows in the search |
| `reviewed` | The day somebody last compared the page with the platform |
| `covers` | Which screens or modules the page explains: `seller:/orders`, `admin:/catalog/brands`, `web:/cart`, `module:wallet` |
| `sources` | The code the page describes. See [Keep the documentation current](/developers/working/keep-the-docs-current/) |
| `offByDefault` | For a feature that is built but switched off |

A page about a switched-off feature explains it in full, as if it were on, and starts with a notice:

```yaml
offByDefault:
  switch: Points program
  where: loyalty.enabled in config/markets/AU.json
  before:
    - The tax adviser has answered the question about points
```

Everybody sees that the feature is not on yet. Only the team edition shows the switch, its place and what must be ready first.

## Icons

Use the icons of the panels, so a reader finds the same shape on the screen:

```md
- <i class="i-layout"></i> **Where:** in the menu of the seller panel, select **Orders**.

Select <i class="i-sliders"></i> **Filter**.
```

- **Before a button that has an icon** in the panel. Take the icon the button has.
- **At the start of a list item or a table row,** when each item has an icon of its own. In a list the icon takes the place of the bullet. It may only illustrate the word, but do not take the icon of another place in the menu, such as `home`.
- **Not** in a heading, not in numbered steps before the text, and never without the word beside it: a screen reader does not read an icon.

The names are in `packages/ui/src/icon/icon.tsx`. A name that is not there fails the check. The icon beside the title of a page comes from its group in `apps/docs/src/nav/`.

## Diagrams

A page with a diagram ends in `.mdx` and imports one of the two components of `src/components/diagrams`:

| Component  | Use it for                                   | Example                                                                              |
| ---------- | -------------------------------------------- | ------------------------------------------------------------------------------------ |
| `Layers`   | Parts, and what lies on top of what          | [The whole platform](/developers/architecture/overview/#the-whole-platform)          |
| `Sequence` | Who asks whom, in order                      | [One order, step by step](/developers/architecture/order-journey/)                   |

You write only the words, and the component draws the boxes and arrows. So a diagram follows the light and dark theme, becomes a list on a phone and can be read aloud. Do not add a picture of a diagram: it cannot do these things, and nobody can correct it.

The maps in [Modules and events](/developers/architecture/domains/) are made from the code. A new module needs one line in `scripts/lib/architecture.mjs`; the build says so if it is missing.

## Two editions

The site is built twice. The **public** edition has the Home pages, the Seller guide and the Buyer guide. The **team** edition has everything. A seller or buyer page must not link to a team page: the build stops when it does.

## Persian

The Home, Words and Buyer guide pages also exist in Persian; the other guides follow. A change to an English page never waits for its translation: the Persian page shows a notice until somebody corrects it. See [Translate a page](/developers/working/translate-a-page/).

## See your page

```bash
pnpm --filter "@mondapac/docs..." build   # once
pnpm --filter @mondapac/docs dev          # then open http://localhost:3005
```
