# On/off controls: toggle or checkbox (admin and seller panels)

Owner decision, 17 Dec 2026 (john). Applies to all new work as well as existing pages.
Audit and reasoning: design/admin/boolean-controls/boolean-controls-fa.html (project files).

## Rule

An on/off **state of a thing** is a toggle (`Switch`), whether it saves at once or with a Save bar:
a setting, a property of an item (Searchable, Active, Show in the menu), visibility, a seller's
access, a single "only ..." filter.

A **checkbox** stays only for:

1. selecting rows or items (bulk actions, "select all", choosing items for a dialog);
2. several choices from one list (filter values, permissions, weekdays, tags, columns, units);
3. a confirmation or one-time option before a button ("I understand ...", "I saved these codes",
   "Skip rows with errors", "Keep me signed in").

A control that is really an action (for example "Add {fleet}") is a button.

Quick test: if the user closes the page and returns tomorrow, should the control still show on or
off, and is it one single thing? Then toggle. If it is one of several options, or only belongs to the
button next to it, checkbox.

## Components (packages/ui)

| Where                                  | Use                             |
| -------------------------------------- | ------------------------------- |
| Row of a settings page (`SettingRow`)  | `SettingSwitch`                 |
| Property in a form or dialog           | `SwitchRow`                     |
| Table cell or toolbar, label elsewhere | bare `Switch` with `aria-label` |

Look: 44 x 24 px switch, state words always beside it ("On" / "Off", or "Open" / "Closed" through
`onText` / `offText`), 44 px touch height below 1024 px, knob follows RTL.
A third state word stands only where off is not off yet: a legal hold whose end is decided reads "Ending"
(Settings > Rules).

## When it saves

- On a page or dialog with a Save bar or Save button, the toggle changes the draft only: attention
  ring, counted by the Save bar, undone by Discard, covered by the unsaved-changes guard. No toggle
  in such a form saves by itself.
- Only a control with no Save bar saves at once: disabled with a loading mark until the server
  answers, short confirmation, back to the old state on error. Turning off something risky keeps
  its confirmation dialog.
- One section never mixes both behaviours. The one exception is the product "Active" toggle, which
  saves at once, with the caption "Saves at once" (`SwitchRow caption`).
- A section outside the page's form may hold switches that save on their own, if each one asks first
  and the section says so (Couriers on Delivery fleets).
- Read-only: the toggle is disabled and the help text says why.

A form read with `FormData` passes `name` (and optionally `value`): a hidden input is sent while the
toggle is on, exactly as a checked checkbox would, so submit behaviour does not change.

## Enforcement

`scripts/check-boolean-controls.mjs` runs in `pnpm boundaries`, so in CI. It fails on a checkbox carrying
`role="switch"` and on any new use of `SettingCheckbox`. Its two lists hold only files not yet
converted; they may shrink and must never grow.

Status (18 Dec 2026): the nine admin settings pages (Assistant, Seller assistant, Promotions, Delivery, Social media, Reviews, Account deletion, Order acceptance, Appearance footer) use `SettingSwitch`. Forms, dialogs, the seller variants table and the Fleets Add button are converted in phase 3 (done). Existing `Switch` rows that still lack state words are tracked in `docs/future-enhancements` (switch-state-text-bare-rows).

## Not done yet

- Switches inside a repeated row (popup and slide placement "Also its subcategories") have no "changed"
  ring: the rows have no stable identity to compare with the saved ones
  (register item FE-20261218-boolean-row-changed-ring).
- `roles/role-editor.tsx` (permissions) and the seller certificate declaration still use `SettingCheckbox`
  without On/Off words; they are real choices and stay checkboxes, so they remain on the guard list.
