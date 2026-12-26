'use client';

import { Icon } from '@mondapac/ui';
import { isSiteIconKey, SiteGlyph } from '@mondapac/ui/site-icons';
import { useTranslations } from 'next-intl';
import type { MenuFacts } from '../mega-menus/use-menu-facts.ts';
import { categoryTarget } from './browse-menu-document.ts';
import type { BrowseCategory, BrowseMenuDocument, SiteMenuLink } from './site-menu-types.ts';

interface Line {
  readonly id: string;
  readonly name: string;
  readonly icon: string | null;
}

/**
 * What buyers get of a draft now (storefront site-menu-public.ts): shortcuts and chosen categories
 * switched off or not live are out (one nobody could check too: never guessed). With every top
 * category chosen, or none of the chosen ones live, the site draws the top of its tree.
 */
export function browseShownOf(
  document: BrowseMenuDocument,
  facts: MenuFacts,
  nameOf: (link: SiteMenuLink) => string,
  categoryNameOf: (entry: BrowseCategory) => string,
): {
  readonly shortcuts: readonly Line[];
  readonly categories: readonly Line[];
  /** The site draws the top categories itself. */
  readonly automatic: boolean;
} {
  const shortcuts = document.shortcuts
    .filter((link) => link.shown && facts.statusOf(link.id, link.target) === 'live')
    .map((link) => ({ id: link.id, name: nameOf(link), icon: link.icon }));
  const chosen = document.categories.automatic
    ? []
    : document.categories.items
        .filter(
          (entry) => entry.shown && facts.statusOf(entry.id, categoryTarget(entry)) === 'live',
        )
        .map((entry) => ({ id: entry.id, name: categoryNameOf(entry), icon: null }));
  if (chosen.length > 0) return { shortcuts, categories: chosen, automatic: false };
  const top = facts.categories.rows
    .filter((row) => row.parentId === null && row.inMenu)
    .map((row) => ({ id: row.id, name: row.name, icon: null }));
  return { shortcuts, categories: top, automatic: true };
}

/**
 * A drawing of the Browse products panel as buyers get it from this draft: the shortcuts, the
 * categories (each opens its subcategories on the site) and the left menu's links at the end.
 * Left to right in every panel language, as the English site it draws.
 */
export function BrowseMenuPreview({
  document,
  facts,
  nameOf,
  categoryNameOf,
}: {
  readonly document: BrowseMenuDocument;
  readonly facts: MenuFacts;
  readonly nameOf: (link: SiteMenuLink) => string;
  readonly categoryNameOf: (entry: BrowseCategory) => string;
}) {
  const t = useTranslations('content.site-menus.browse.preview');
  const { shortcuts, categories, automatic } = browseShownOf(
    document,
    facts,
    nameOf,
    categoryNameOf,
  );
  return (
    <div
      aria-label={t('label')}
      role="group"
      dir="ltr"
      className="mx-auto flex w-full max-w-[22rem] flex-col gap-3 rounded-lg border border-line bg-surface p-3"
    >
      <p className="m-0 flex items-center justify-between gap-2 text-sm font-semibold">
        {t('title')}
        <Icon name="x" />
      </p>
      <p className="m-0 text-xs font-semibold tracking-wide rtl:tracking-normal text-fg-muted uppercase">
        {t('shortcuts')}
      </p>
      {shortcuts.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">
          <bdi>{t('no-shortcuts')}</bdi>
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {shortcuts.map((line) => (
            <li
              key={line.id}
              className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-sm"
            >
              {line.icon !== null && isSiteIconKey(line.icon) ? (
                <SiteGlyph name={line.icon} className="size-4 shrink-0" />
              ) : null}
              <span className="min-w-0 break-words">{line.name}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="m-0 text-xs font-semibold tracking-wide rtl:tracking-normal text-fg-muted uppercase">
        {t('categories')}
      </p>
      {categories.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">
          <bdi>{t('no-categories')}</bdi>
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {categories.map((line) => (
            <li
              key={line.id}
              className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm"
            >
              <span className="min-w-0 break-words">{line.name}</span>
              <Icon name="chevron-right" mirror={false} />
            </li>
          ))}
        </ul>
      )}
      {automatic && !document.categories.automatic ? (
        <p className="m-0 text-xs text-fg-muted">
          <bdi>{t('none-live')}</bdi>
        </p>
      ) : null}
      <p className="m-0 text-xs font-semibold tracking-wide rtl:tracking-normal text-fg-muted uppercase">
        {t('more-from')}
      </p>
      <p className="m-0 text-sm text-fg-muted">
        <bdi>{t('left-links')}</bdi>
      </p>
    </div>
  );
}
