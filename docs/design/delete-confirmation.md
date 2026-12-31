# Delete and remove: ask first (admin and seller panels)

Owner decision, 24 Dec 2026 (john). Applies to all new work as well as existing pages. It replaces the
earlier habit of a draft or an Undo toast **instead of** a question; Undo stays, after the question.

## Rule

A control that deletes or removes something opens a dialog first. The dialog

- names the thing: "Remove Summer specials?";
- says what happens and whether it can be brought back;
- has a red button with the verb of the action (Remove, Delete, Discard) and Cancel, with the focus on Cancel.

| Case                                                                                               | Use                                             |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Deletes or removes on the server                                                                   | `ConfirmAction` level 2                         |
| The same, irreversible and felt by others, money, security                                         | `ConfirmAction` level 3 (types the name)        |
| Takes an item with its own content out of a draft or form: slide, menu item, section, picture, row | `useConfirmRemove` (`src/shared` of each panel) |
| A step in the page with words of its own, or a small server delete whose page shows the refusal    | `useConfirm` (packages/ui)                      |

`useConfirm` and `useConfirmRemove` run the step after the dialog has closed and given the focus back, so
a step that moves the focus to the next row keeps it. `ConfirmAction` used directly stays open while the
server works and shows a refusal in the dialog; prefer it for a delete that is often refused.

Two exceptions to level 3. The first: "It leaked" on Settings › Connections cannot be undone but is level 2. The key has
to stop fast, the admin chooses it by name, and the two-step code follows (Reza, 27 Dec 2026).

A second one: "Close account" on a seller's payout account closes it at Stripe for good and is level 2 too.
It has to be fast when somebody else controls the account, and the two-step code follows (Reza, 31 Dec 2026).

An empty new row asks too: one rule, no guessing about when a question comes.

## No question

- the X of a filter chip, and Clear selection;
- the X of a small chip that one click or a few letters bring back (a tag, an allergen, a spelling);
- Discard of a Save bar and emptying one field of a form;
- Archive, Hide or a toggle that the same place turns back at once. An archive that cannot be undone asks.

A CMS page that was never published is deleted at level 3 (`page-remove-dialogs.tsx`); the same file asks
for its Archive, which cannot be undone.

A Discard that deletes something stored on the server (the suggestions of a price list or a bulk edit) asks.

## Enforcement

`scripts/check-delete-confirmation.mjs` runs in `pnpm boundaries`, so in CI. A panel file with a delete or
remove control must hold a question, or be named in the script with the file that asks for it or the reason
it needs none. It reads files, not behaviour, so a review still looks at each new removal in a file that
already asks for another one.

In specs, answer the question with `agree()` from `test/confirm-question.ts` of each panel.
