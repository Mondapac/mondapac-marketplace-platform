// Delete rule guard (docs/design/delete-confirmation.md). Run by `pnpm boundaries`, so by
// `pnpm verify` and CI: a control that deletes or removes something asks first. A panel file has
// such a control when it draws the trash icon, uses a label whose key starts or ends with remove
// or delete, or sends a DELETE. That file must then hold the question itself (`useConfirm`,
// `useConfirmRemove`, `ConfirmAction`, or a dialog with a red `destructive-solid` button), or be
// named below:
//   ASKED_BY     another file asks (the parent opens the question, or a shared part does);
//   NO_QUESTION  the rule needs none (doc, "No question"), with the reason.
// A listed file that no longer has such a control, or that asks by itself now, also fails.
//
// The check reads files, not behaviour: a file with one asked and one unasked control passes, so a
// review still looks at each new removal.
//
// Usage: node scripts/check-delete-confirmation.mjs [repo-root]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** file -> the file that asks. */
export const ASKED_BY = {
  'apps/admin/src/account-deletion/cancel-dialog.tsx':
    'apps/admin/src/account-deletion/reason-dialog.tsx',
  'apps/admin/src/blocked-words/blocked-words-list.tsx':
    'apps/admin/src/blocked-words/word-dialogs.tsx',
  'apps/admin/src/blog/categories/categories-tab.tsx':
    'apps/admin/src/blog/categories/category-dialogs.tsx',
  'apps/admin/src/blog/tags/tags-tab.tsx': 'apps/admin/src/blog/tags/tag-dialogs.tsx',
  'apps/admin/src/catalog/products-saved-manage.tsx':
    'packages/ui/src/list/saved-filter-dialogs.tsx',
  'apps/admin/src/content/pages/module-row.tsx': 'apps/admin/src/content/pages/page-content.tsx',
  'apps/admin/src/content/pages/new-page-form.tsx':
    'apps/admin/src/content/pages/new-page-start.tsx',
  'apps/admin/src/content/pages/page-actions.tsx':
    'apps/admin/src/content/pages/page-remove-dialogs.tsx',
  'apps/admin/src/content/pages/pages-list.tsx':
    'apps/admin/src/content/pages/page-remove-dialogs.tsx',
  'apps/admin/src/content/site-menus/category-form.tsx':
    'apps/admin/src/content/site-menus/browse-menu-editor.tsx',
  'apps/admin/src/content/site-menus/link-form.tsx':
    'apps/admin/src/content/site-menus/left-menu-editor.tsx',
  'apps/admin/src/content/sliders/slide-rows.tsx':
    'apps/admin/src/content/sliders/slider-editor.tsx',
  'apps/admin/src/customers/customer-page.tsx': 'apps/admin/src/account-deletion/reason-dialog.tsx',
  'apps/admin/src/customers/customers-bulk.tsx':
    'apps/admin/src/customers/group-members-dialog.tsx',
  'apps/admin/src/customers/customers-saved.tsx': 'packages/ui/src/list/saved-filter-dialogs.tsx',
  'apps/admin/src/customers/group-chips.tsx': 'apps/admin/src/customers/group-members-dialog.tsx',
  'apps/admin/src/free-delivery-list/own-amounts-list.tsx':
    'apps/admin/src/free-delivery-list/amount-dialogs.tsx',
  'apps/admin/src/marketing/campaign-commands.ts': 'apps/admin/src/marketing/campaign-dialogs.tsx',
  'apps/admin/src/marketing/campaign-links.tsx':
    'apps/admin/src/marketing/campaign-link-dialogs.tsx',
  'apps/admin/src/orders/orders-saved-views.tsx':
    'packages/ui/src/list-views/saved-view-dialogs.tsx',
  'apps/admin/src/sales/sales-saved-views.tsx': 'packages/ui/src/list-views/saved-view-dialogs.tsx',
  'apps/admin/src/tax/tax-panel.tsx': 'apps/admin/src/tax/confirm-dialog.tsx',
  'apps/seller/src/catalog/offers-saved-views.tsx':
    'packages/ui/src/list-views/saved-view-dialogs.tsx',
  'apps/seller/src/catalog/products-saved.tsx': 'packages/ui/src/list/saved-filter-dialogs.tsx',
  'apps/seller/src/orders/orders-saved-views.tsx':
    'packages/ui/src/list-views/saved-view-dialogs.tsx',
  'apps/seller/src/reviews/saved-views.tsx': 'packages/ui/src/list-views/saved-view-dialogs.tsx',
};

/** file -> why no question is needed there. */
export const NO_QUESTION = {
  'apps/admin/src/blog/editor/tag-combobox.tsx':
    'the X of a chosen tag: one click chooses it again',
  'apps/admin/src/brands/brand-page-spellings.tsx':
    'the X of a spelling chip, a word in a form with a Save bar',
  'apps/admin/src/categories/category-allergen-preset.tsx':
    'the X of a chosen allergen: one click chooses it again',
  'apps/admin/src/commission/rate-card.tsx':
    'Reset to Market rate: asks in a dialog of its own, with a review note',
  'apps/admin/src/content/pages/swap-module.ts': 'part of Convert, which asks in its own dialog',
  'apps/admin/src/nav.ts': 'the icon of a menu entry',
  'apps/admin/src/server/bff.ts': 'the server side of the calls',
  'apps/seller/src/push/this-device.ts':
    'turns notifications off for this browser: a toggle, on again with one click',
  'apps/seller/src/store-profile/use-minimum-order.tsx':
    'empties one field of a form with a Save bar',
};

const DIRS = ['apps/admin/src', 'apps/seller/src'];
const SKIP = new Set(['node_modules', '.next', 'dist', 'coverage']);

// Words handed to a shared part under a name such as `remove:` or `deleteConfirm:`, and the X of a
// filter chip: the part itself decides, so these are no control of this file.
const HANDED_ON =
  /\b(?:remove|delete)[A-Za-z]*:\s*(?:\([^)]*\)\s*=>\s*)?t[A-Za-z]*\(\s*["'][^"']+["']|["'](?:chip-remove|filter\.remove)["']/gu;
const REMOVES = [
  /\bicon(?:=|: )["']trash["']|\bname=["']trash["']/u,
  /\bt[A-Za-z]*\(\s*(?:[^()"'`]*\?\s*)?[`'"](?:[^`'"]*\.)?(?:(?:remove|delete)(?:-[a-z-]+)?|[a-z-]+-(?:remove|delete))[`'"]/u,
  // A call that deletes on the server; a method in a type (`'POST' | 'DELETE'`) is no call.
  /(?<!\|\s*)["']DELETE["']\s*,/u,
];
const ASKS = /\buseConfirm(?:Remove)?\(|<ConfirmAction\b|["']destructive-solid["']/u;

export const removes = (text) => {
  const own = text.replaceAll(HANDED_ON, '');
  return REMOVES.some((pattern) => pattern.test(own));
};
export const asks = (text) => ASKS.test(text);

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/u.test(name) && !/\.spec\.tsx?$/u.test(name)) out.push(full);
  }
  return out;
}

export function check(root, { askedBy = ASKED_BY, noQuestion = NO_QUESTION } = {}) {
  const problems = [];
  const files = new Map();
  for (const dir of DIRS) {
    const full = path.join(root, dir);
    if (!existsSync(full)) continue;
    for (const file of walk(full, [])) {
      files.set(path.relative(root, file).split(path.sep).join('/'), readFileSync(file, 'utf8'));
    }
  }
  const listed = new Set([...Object.keys(askedBy), ...Object.keys(noQuestion)]);
  for (const [rel, text] of files) {
    if (removes(text) && !asks(text) && !listed.has(rel)) {
      problems.push(
        `${rel}: deletes or removes without a question; use useConfirmRemove or ConfirmAction`,
      );
    }
  }
  for (const rel of listed) {
    const text = files.get(rel);
    if (text === undefined || !removes(text) || asks(text)) {
      problems.push(`${rel}: needs no exception any more; remove it from the guard list`);
    }
  }
  for (const [rel, asker] of Object.entries(askedBy)) {
    const text =
      files.get(asker) ??
      (existsSync(path.join(root, asker)) ? readFileSync(path.join(root, asker), 'utf8') : '');
    if (!asks(text)) problems.push(`${rel}: ${asker} should ask for it, but holds no question`);
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = check(path.resolve(process.argv[2] ?? '.'));
  if (problems.length > 0) {
    console.error(
      `Delete rule (docs/design/delete-confirmation.md) broken:\n- ${problems.join('\n- ')}`,
    );
    process.exit(1);
  }
  console.log('Delete rule: ok');
}
