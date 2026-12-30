---
title: Accessibility
description: How we make sure that everybody can use the site and the panels, and how to check your page.
reviewed: 2026-12-30
sources:
  - packages/ui/src/styles.css
  - docs/adr/0033-*.md
  - packages/ui/src/overlay/dialog.tsx
  - docs/design/tokens/color.light.json
---

Some people use only the keyboard. Some hear the page instead of seeing it. Some need large text, or read from right to left. The parts in `packages/ui` help them already. This page shows what you still have to do yourself. We aim at level AA of WCAG 2.2, the usual standard.

## Check your page in ten minutes

1. **Put the mouse away.** Go through the page with Tab. Can you reach everything, in a sensible order? Can you always see where you are?
2. **Open a dialog** and close it with Escape. Are you back on the button that opened it?
3. **Make it narrow**: 375 pixels. Nothing may be cut off, and the page may not move sideways.
4. **Make the text large**: 200% in the browser.
5. **Dark mode.** Can you read everything?
6. **Check right to left.** Persian and Arabic are written that way. With the sample data, open **Settings › Languages** in the admin panel and use the preview of one of them. Nothing may stand on the wrong side.
7. **Listen.** Go through it once with VoiceOver on a Mac or NVDA on Windows.

## Rules

- A button is a `button`, a link is a link. A `div` with a click is neither.
- Each field has a label that stays when you type.
- An error says what is wrong and what to do. It stands beside the field and is read aloud.
- Colour is never the only sign. A red dot has a word beside it.
- An icon alone has a name for people who cannot see it. Better: write the word.
- A picture has a short text. If it only decorates, the text is empty.
- What is pressed on a phone is at least 44 pixels high.
- After an action, the focus goes somewhere sensible: not to the top of the page, and never nowhere.
- Something that changes by itself, like "Saved", is announced.

## Example: the focus after a delete

A seller deletes the third of five addresses. The dialog closes, and the button that opened it does not exist any more. If you do nothing, the keyboard is at the start of the page. The right way: the focus goes to the next address, and the message "Address deleted" is read aloud. `ConfirmAction` asks the question. Your code moves the focus when the server has answered.

## Test it

The tests of the screens look for parts by role and name, as a screen reader does:

```ts
await user.click(screen.getByRole('button', { name: 'Remove' }));
expect(screen.getByRole('dialog', { name: 'Remove Home?' })).toBeVisible();
```

If a test cannot find a button by its name, a person who listens cannot either.

## If something goes wrong

| You see | Look at |
| --- | --- |
| The ring around the focused part is missing | A style took it away. Use the token for the focus ring |
| The page moves sideways on a phone | A long word or a wide table |
| A label is read twice | The icon has a name and a word beside it. Hide the icon |
