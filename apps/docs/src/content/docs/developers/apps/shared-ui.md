---
title: Shared UI and design tokens
description: "The folder packages/ui: the parts every screen is made of, and where colours come from."
reviewed: 2026-12-30
sources:
  - packages/ui/src/index.ts
  - packages/ui/src/styles.css
  - docs/design/tokens/*.json
  - docs/design/boolean-controls.md
  - docs/design/delete-confirmation.md
---

A button looks and works the same everywhere because there is only one. It is in `packages/ui`. Use this page when you build a screen, before you write a part of your own.

## What is there

| Folder | For |
| --- | --- |
| `form` | Buttons, fields, switches, selects, cards, banners |
| `list`, `list-views` | Long lists, filters, saved views, export |
| `overlay` | Dialogs, menus, side panels, the question before a delete |
| `shell` | The frame: menu, top bar, tabs |
| `feedback` | The short message after an action |
| `icon` | All icons, by name |
| `theme` | Light, dark, or like the computer |
| `writer` | The AI writing helper |

Most of what you may use is in `packages/ui/src/index.ts`. The rest is under `exports` in its `package.json`.

## Which part for what

| You need | Use |
| --- | --- |
| Something is on or off | `SettingSwitch` in settings, `SwitchRow` in a form |
| One of a few choices | `SegmentedControl` or `RadioGroup` |
| One of many choices | `Select` or a search field |
| Several choices | Checkboxes |
| Delete or remove | `ConfirmAction` or `useConfirm` |
| A long list | `SuperList`, see [Lists](/developers/apps/lists/) |
| Nothing to show yet | `EmptyState`, with one sentence and one button |

A quick test for switch or checkbox: you close the page and come back tomorrow. If it is still on or off, it is a switch.

## Colours and sizes: tokens

No screen writes a colour or a size as a number. It uses a name, such as "text, muted" or "status, warning". These names are **design tokens**. They come from the design file in Figma and are saved in `docs/design/tokens`.

- `tokens.css` is made by a tool. Do not edit it by hand.
- Each colour has a light and a dark value. If you use the name, dark mode works by itself.
- Panels use smaller sizes on a computer and larger ones on a touch screen. The tokens hold both.

## Add a new part

1. Look again whether something close exists. A new property is often better than a new part.
2. Build it in `packages/ui/src` with tokens only. It knows no module and calls no API.
3. Think of each state: normal, hover, focus, off, loading, error, a very long text.
4. Test it with the keyboard, in dark mode, and from right to left.
5. Export it from `index.ts`, with a test.
6. Tell the UI designer so that it gets into the design file.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A colour is wrong only in dark mode | A fixed colour instead of a token |
| `check-boolean-controls` fails | A checkbox stands for an on/off state |
| `check-delete-confirmation` fails | A delete button does not ask first |
| The part looks right, but its text shows a key | The panel did not hand in its text. `packages/ui` has only a few English words of its own |
