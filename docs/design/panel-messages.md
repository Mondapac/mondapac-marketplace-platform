# Panel texts: every page carries only its own

The texts of a panel are in `apps/<panel>/messages/en.json`. The server has all of them. The browser
gets only the ones the client components of the open page can use, so a page stays light also when
the panel has several languages (PR 0.4 of the translation plan).

## How it works

- `src/i18n/route-texts.json` lists, per folder of `app/`, the sections and texts that folder sends
  (`"(shell)/orders": ["orders", "shipments.filter"]`). A path stands for everything below it.
- The `layout.tsx` of each listed folder wraps its pages in `<RouteTexts folder="…">`. A page gets
  the texts of its folder and of every folder around it. A layout stays while the user moves inside
  its folder, so those texts are sent once.
- `''` is the root: only what the error page needs. `(shell)` holds the frame of the panel (menu,
  bell, palette, two-step code, list parts) and the home page. `(auth)` holds the sign-in pages.
- The texts of the Help panel are not listed: each goes to the deepest folder that holds its page,
  from `src/help/help-registry.ts`.
- Server components read texts with `getTranslations` as before. Nothing has to be listed for them.

## When you add or change a page

1. Write the component and its texts as always.
2. Run `node scripts/check-panel-messages.mjs --write`. It adds what is missing, takes out what no
   page uses, and leaves the other lines alone.
3. A new page works without a folder of its own: it uses the nearest listed folder. Give it one
   (a line in the file with `[]`, a `layout.tsx` like the others, then step 2) when its own texts
   are more than about 7 KB and the pages beside it do not need them.

`pnpm boundaries` runs the same check without `--write`, so CI fails when a client component can use a
text its page does not send. Without the check the user would see the key.

## Texts the check cannot name

The check reads the code: `t('title')`, `` t(`status.${status}`) `` and whole paths in constants
(`'orders.error.stale'`) are found, also put together with `+`, through every file a client component imports. When the code
does not say which section is read, put a comment on the line above:

```ts
// messages: sellers.address
t.has(field.labelKey) ? t(field.labelKey) : field.key;
```

- Name the sections, with `, ` between them.
- `// messages: by caller` is for a shared component whose section is chosen by the file that uses
  it, as a text with a dot (`'categories.revisions'`) or as `ns` or `listNs`. The check finds it
  there. A section of one word (`'sellers'`) is found only under those two names: do not give it as
  another prop (`section="sellers"`) or to a hook of your own.
- The check asks for the comment on a section or a first part it cannot work out, on `t.has(…)` of an
  unknown whole path (such a path can come from the Market configuration), and where the
  `useTranslations` hook itself is handed on.
- It does not ask when a whole path from the API is read with `t(…)` alone. Ask with `t.has` first:
  the panel may not have that text anyway.
- It does ask when a key is put together from parts and the first part is unknown, also in a
  constant or with `join`. A key built in a `let` is not seen: use `const`.
- A text, a section or a comment that names a path `en.json` does not have fails the check. A helper
  that gets a translator calls it `t` or `tSomething`, or the check does not see its reads.
- `app/global-error.tsx`, if a panel gets one, has no texts: it replaces the root layout.
- The code of `packages/ui` is not followed. The paged list there reads `sales-lists` and `load`,
  which the wrapper in each panel names in a comment; a spec compares the two.
- `useMessages` is refused outside the Help panel.
