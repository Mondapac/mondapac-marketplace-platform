---
title: Design first
description: What to clear up before you write code, and when to use what already exists.
reviewed: 2026-12-30
sources:
  - docs/design/figma/update-procedure.md
  - docs/process/speed-mode.md
  - docs/adr/0017-*.md
---

It is cheaper to change a sentence than a screen, and cheaper to change a screen than a table. So we clear up the hard questions before the code. This page is for a developer or designer who gets a new task.

## Before you start: five questions

1. **Who** does this, and what do they want in the end?
2. **Where** do they come from, and where do they go next?
3. **What can go wrong**, and what does the person see then?
4. **Who may not** do it?
5. **How do we turn it off** if it goes badly?

Write the answers in a few sentences. If one is missing, ask. Do not guess: a wrong guess costs more than a day of waiting.

## The screen

1. Look for a screen that is already like it, and copy its way. A person who knows one page then knows yours too.
2. Use the parts and tokens of [Shared UI](/developers/apps/shared-ui/). Do not draw a new button.
3. Think of all states: empty, loading, error, one, very many, no permission.
4. Draw it for a phone as well, not only for a wide screen.
5. Write the real words. "Lorem ipsum" hides the problems.

## A new part

1. Use what exists in `packages/ui`, if it is close enough.
2. If not, build the part there, with the colours and sizes of the tokens.
3. Tell the UI designer, so that it is drawn in the design file afterwards.

The design file in Figma, "MondaPac Design System", is the source of colours and sizes. Before, a part was drawn there first and coded after that. The team has turned this order around for now, to work faster.

## The settings question

A number that somebody may want to change next year is a setting, not code. A number of the law always is. Ask: who may change it, from when does the new value count, and what happens to things that are already running?

## Example

Task: "Buyers should be able to change the delivery day."

- *Who and why:* a buyer who will not be at home.
- *Wrong:* the courier is already booked. Then the button is gone, and a sentence says why.
- *Who may not:* a guest without the link of the order.
- *Turn off:* a switch of the Market, off at first.
- *Setting:* until how many hours before.

Only now is it clear that `shipping` must answer "may it still change?", and that the page needs three states, not one.

## If something goes wrong

| You see | What to do |
| --- | --- |
| Two people understood the task differently | Go back to the five questions together |
| No part fits | Ask the UI designer before you build one |
| The task grows while you work | Finish the first small piece, and make a new task of the rest |
