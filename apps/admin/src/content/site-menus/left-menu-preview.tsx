'use client';

import { Icon } from '@mondapac/ui';
import { isSiteIconKey, SiteGlyph } from '@mondapac/ui/site-icons';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { MenuFacts } from '../mega-menus/use-menu-facts.ts';
import type { LeftMenuDocument, SiteMenuLink } from './site-menu-types.ts';

export type PreviewDevice = 'desktop' | 'mobile';

interface Line {
  readonly id: string;
  readonly name: string;
  readonly icon: string | null;
  readonly external: boolean;
}

/**
 * What buyers get of a draft now: links switched off or not live are out (one nobody could check
 * too: never guessed), and the "Show more" line counts the live links above it, as on the site.
 */
export function shownOf(
  document: LeftMenuDocument,
  facts: MenuFacts,
  nameOf: (link: SiteMenuLink) => string,
): { readonly above: readonly Line[]; readonly below: readonly Line[] } {
  const lineOf = (link: SiteMenuLink): Line => ({
    id: link.id,
    name: nameOf(link),
    icon: link.icon,
    external: link.target.kind === 'external',
  });
  const live = (link: SiteMenuLink) =>
    link.shown && facts.statusOf(link.id, link.target) === 'live';
  const cut = document.showMoreAfter ?? document.items.length;
  const above = document.items.slice(0, cut).filter(live).map(lineOf);
  const below = document.items.slice(cut).filter(live).map(lineOf);
  // Nothing live above the line: every link shows, with no button.
  return above.length === 0 ? { above: below, below: [] } : { above, below };
}

const Glyph = ({ name }: { readonly name: string | null }) =>
  name !== null && isSiteIconKey(name) ? (
    <SiteGlyph name={name} className="mt-0.5 size-4 shrink-0" />
  ) : (
    <span aria-hidden="true" className="inline-block size-4 shrink-0" />
  );

/**
 * A drawing of the left menu as buyers get it from this draft: on a computer the side menu with its
 * "Show more" button, on a phone the end of the Browse drawer, where every link shows at once.
 * With no live link the site shows its usual links, and the preview says so. Left to right in every
 * panel language, as the English site it draws.
 */
export function LeftMenuPreview({
  device,
  document,
  facts,
  nameOf,
}: {
  readonly device: PreviewDevice;
  readonly document: LeftMenuDocument;
  readonly facts: MenuFacts;
  readonly nameOf: (link: SiteMenuLink) => string;
}) {
  const t = useTranslations('content.site-menus.preview');
  const [more, setMore] = useState(false);
  const { above, below } = shownOf(document, facts, nameOf);
  const none = above.length === 0;
  const row = (line: Line) => (
    <li key={line.id} className="flex items-start gap-2 rounded-md px-2 py-1.5 text-sm">
      <Glyph name={line.icon} />
      <span className="min-w-0 break-words">{line.name}</span>
      {line.external ? (
        <span className="ms-auto text-fg-muted">
          <Icon name="link" />
          <span className="sr-only">{t('new-tab')}</span>
        </span>
      ) : null}
    </li>
  );
  if (device === 'mobile') {
    return (
      <div
        dir="ltr"
        className="mx-auto flex w-full max-w-[22rem] flex-col gap-3 rounded-lg border border-line bg-surface p-3"
      >
        <p className="m-0 text-sm font-semibold">{t('browse')}</p>
        <div aria-hidden="true" className="flex flex-col gap-1.5">
          {[70, 55, 60].map((width) => (
            <span key={width} className="h-2 rounded-xs bg-muted" style={{ width: `${width}%` }} />
          ))}
        </div>
        <p className="m-0 text-xs font-semibold tracking-wide rtl:tracking-normal text-fg-muted uppercase">
          {t('more-from')}
        </p>
        {none ? (
          <p className="m-0 text-sm text-fg-muted">
            <bdi>{t('defaults')}</bdi>
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">{[...above, ...below].map(row)}</ul>
        )}
        <p className="m-0 text-xs text-fg-muted">
          <bdi>{t('phone-repeats')}</bdi>
        </p>
      </div>
    );
  }
  return (
    <nav
      aria-label={t('label')}
      dir="ltr"
      className="flex w-full max-w-[15rem] flex-col gap-0.5 rounded-lg border border-line bg-surface p-2"
    >
      <p className="m-0 flex items-center gap-2 rounded-md bg-muted px-2 py-1.5 text-sm font-semibold">
        <Icon name="menu" />
        {t('browse')}
      </p>
      {none ? (
        <p className="m-0 px-2 py-1.5 text-sm text-fg-muted">
          <bdi>{t('defaults')}</bdi>
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {above.map(row)}
          {more ? below.map(row) : null}
        </ul>
      )}
      {below.length > 0 ? (
        <button
          type="button"
          aria-expanded={more}
          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm text-link"
          onClick={() => setMore(!more)}
        >
          <Icon name={more ? 'chevron-up' : 'chevron-down'} />
          {more ? t('show-less') : t('show-more')}
        </button>
      ) : null}
      <hr className="my-1 border-line" />
      <p className="m-0 flex items-center gap-2 px-2 py-1.5 text-sm">
        <Icon name="user" />
        {t('account')}
      </p>
    </nav>
  );
}
