'use client';

import { Icon } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { columnTitle } from './columns-panel.tsx';
import { nameOf, type MenuTools } from './menu-tools.ts';
import type { MenuBarItem, MenuDocument, MenuLink, MenuTarget } from './menu-types.ts';

interface Line {
  readonly id: string;
  readonly name: string;
  readonly picture: string | null;
}
interface Section {
  readonly id: string;
  readonly title: string;
  readonly lines: readonly Line[];
  /** The category behind it can be opened as a whole. */
  readonly all: boolean;
}
interface Shown {
  readonly id: string;
  readonly name: string;
  /** Buyers can go to the item itself ("See all"). */
  readonly goes: boolean;
  readonly sections: readonly Section[];
  readonly look: 'link' | 'columns' | 'tiles' | 'list';
  readonly banner: {
    readonly picture: string;
    readonly title: string;
    readonly text: string | null;
    readonly link: string;
  } | null;
}

/**
 * What buyers get of a draft now: entries that are not live, columns with nothing left and items
 * with nothing left are out, as on the site.
 */
function shownOf(document: MenuDocument, tools: MenuTools): readonly Shown[] {
  const { facts } = tools;
  // An entry nobody could check is out, like one that is not live: never guessed.
  const live = (id: string, target: MenuTarget) => facts.statusOf(id, target) === 'live';
  const linesOf = (links: readonly MenuLink[]): readonly Line[] =>
    links
      .filter((link) => live(link.id, link.target))
      .map((link) => ({
        id: link.id,
        name: nameOf(link, facts, ''),
        picture: facts.of(link.target).picture,
      }));
  const partsOf = (item: MenuBarItem): Pick<Shown, 'sections' | 'look' | 'banner'> => {
    const { panel } = item;
    const none = { sections: [], look: 'link', banner: null } as const;
    if (panel === null) return none;
    if (panel.kind === 'list' || panel.kind === 'tiles') {
      const lines =
        panel.kind === 'list'
          ? linesOf(panel.links)
          : linesOf(panel.tiles).map((line) => {
              const own = panel.tiles.find((tile) => tile.id === line.id)?.image ?? null;
              return own === null ? line : { ...line, picture: tools.pictureUrl(own.ref) };
            });
      if (lines.length === 0) return none;
      return {
        look: panel.kind,
        banner: null,
        sections: [{ id: panel.kind, title: '', lines, all: false }],
      };
    }
    const sections = panel.columns.flatMap((column): readonly Section[] => {
      const open =
        column.kind === 'category' && live(column.id, { kind: 'category', id: column.categoryId });
      const lines =
        column.kind === 'links'
          ? linesOf(column.links)
          : open
            ? facts
                .childrenOf(column.categoryId)
                .slice(0, column.limit)
                .map((row) => ({ id: row.id, name: row.name, picture: null }))
            : [];
      return lines.length === 0
        ? []
        : [{ id: column.id, title: columnTitle(column, tools, ''), lines, all: open }];
    });
    if (sections.length === 0) return none;
    const banner = panel.kind === 'columns-banner' ? panel.banner : null;
    return {
      look: 'columns',
      sections,
      banner:
        banner !== null && live(banner.id, banner.target)
          ? {
              picture: tools.pictureUrl(banner.image.ref),
              title: banner.title,
              text: banner.text,
              link: banner.linkLabel,
            }
          : null,
    };
  };
  return document.items.flatMap((item) => {
    if (!item.shown) return [];
    const goes = item.target !== null && live(item.id, item.target);
    const parts = partsOf(item);
    if (!goes && parts.sections.length === 0) return [];
    return [{ id: item.id, name: nameOf(item, tools.facts, ''), goes, ...parts }];
  });
}

/**
 * The menu as buyers will see it, drawn from the unsaved draft: the bar with the panel of one item
 * open beside the left menu, or the menu's own drawer on a phone (design v6, sections 3 and 5). A plain mock, not the site's own component: the panel
 * never imports the storefront. It reads from left to right in every panel language, as the English
 * site it draws.
 */
export function MenuPreview({
  document,
  first,
  device,
  tools,
}: {
  readonly document: MenuDocument;
  /** The item the admin is editing: its panel is open first. */
  readonly first: string | null;
  readonly device: 'desktop' | 'mobile';
  readonly tools: MenuTools;
}) {
  const t = useTranslations('content.mega-menus.preview');
  const items = shownOf(document, tools);
  const [open, setOpen] = useState<string | null>(first);
  if (items.length === 0)
    return (
      <p className="m-0 text-fg-muted">
        <bdi>{t('empty')}</bdi>
      </p>
    );
  if (device === 'mobile') return <PhoneMenu items={items} />;
  const current =
    items.find((item) => item.id === open && item.look !== 'link') ??
    items.find((item) => item.look !== 'link');
  return (
    <div
      data-testid="menu-preview"
      dir="ltr"
      className="min-w-0 overflow-x-auto rounded-md border border-line bg-surface"
    >
      {/* The bar starts at 900 px on the site; a narrower screen scrolls the preview sideways. */}
      <div className="min-h-80 min-w-[56rem]">
        <div
          role="group"
          aria-label={t('bar')}
          className="flex flex-wrap gap-x-1 border-b border-line px-3"
        >
          {items.map((item) =>
            item.look === 'link' ? (
              <span key={item.id} className="px-3 py-3 text-sm font-medium">
                {item.name}
              </span>
            ) : (
              <button
                key={item.id}
                type="button"
                aria-pressed={item === current}
                onClick={() => setOpen(item.id)}
                className={`flex cursor-pointer items-center gap-1 border-b-2 px-3 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-focus ${
                  item === current ? 'border-accent text-link' : 'border-transparent'
                }`}
              >
                {item.name}
                <Icon name="chevron-down" />
              </button>
            ),
          )}
        </div>
        <div className="flex min-w-0">
          {/* The left menu stays beside the panel: the mega menu never covers or replaces it. */}
          <div
            aria-hidden="true"
            className="flex w-44 shrink-0 flex-col gap-3 border-e border-line bg-muted/40 p-3"
          >
            <span className="rounded-md border border-line-control bg-surface px-3 py-2 text-sm font-medium">
              {t('browse')}
            </span>
            {[24, 16, 20].map((width) => (
              <span
                key={width}
                className="h-2 rounded-full bg-line"
                style={{ width: `${width * 4}px` }}
              />
            ))}
          </div>
          {current === undefined ? null : (
            <div
              className={`min-w-0 flex-1 p-5 text-sm ${current.look === 'list' ? 'max-w-72' : ''}`}
            >
              <p className="m-0 mb-3 flex flex-wrap items-baseline gap-x-4">
                <span className="text-base font-semibold">{current.name}</span>
                {current.goes ? (
                  <span className="font-medium text-link">
                    {t('see-all', { name: current.name })}
                  </span>
                ) : null}
              </p>
              <div className="flex min-w-0 gap-6">
                <div
                  className={`min-w-0 flex-1 ${
                    current.look === 'columns'
                      ? 'grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] items-start gap-6'
                      : ''
                  }`}
                >
                  {current.sections.map((section) => (
                    <div key={section.id} className="min-w-0">
                      {section.title === '' ? null : (
                        <p className="m-0 mb-2 font-semibold break-words">{section.title}</p>
                      )}
                      {current.look === 'tiles' ? (
                        <Tiles lines={section.lines} />
                      ) : (
                        <ul className="m-0 flex list-none flex-col gap-2 p-0">
                          {section.lines.map((line) => (
                            <li key={line.id} className="line-clamp-2 break-words">
                              {line.name}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
                {current.banner === null ? null : (
                  <Banner banner={current.banner} className="w-64 shrink-0" />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Picture({ src, className }: { readonly src: string | null; readonly className: string }) {
  return src === null ? (
    <span
      aria-hidden="true"
      className={`flex items-center justify-center bg-muted text-icon ${className}`}
    >
      <Icon name="image" />
    </span>
  ) : (
    <img src={src} alt="" className={`bg-muted object-cover ${className}`} />
  );
}

function Tiles({ lines }: { readonly lines: readonly Line[] }) {
  return (
    <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-4 p-0">
      {lines.map((line) => (
        <li key={line.id} className="flex min-w-0 flex-col items-center gap-2 text-center">
          <Picture src={line.picture} className="aspect-square w-full rounded-md" />
          <span className="line-clamp-2 break-words">{line.name}</span>
        </li>
      ))}
    </ul>
  );
}

function Banner({
  banner,
  className = '',
}: {
  readonly banner: NonNullable<Shown['banner']>;
  readonly className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <Picture src={banner.picture} className="mb-1 aspect-[16/9] w-full rounded-md" />
      <span className="font-semibold break-words">{banner.title}</span>
      {banner.text === null ? null : (
        <span className="break-words text-fg-muted">{banner.text}</span>
      )}
      <span className="font-medium text-link">{banner.link}</span>
    </div>
  );
}

const ROW =
  'flex min-h-11 w-full items-center justify-between gap-2 border-b border-line-row py-2 text-start';

/** The drawer behind the menu button: the items, then one item's columns as an accordion. */
function PhoneMenu({ items }: { readonly items: readonly Shown[] }) {
  const t = useTranslations('content.mega-menus.preview');
  const [level, setLevel] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState<string | null>(null);
  const current = items.find((item) => item.id === level);
  return (
    <div
      data-testid="menu-preview"
      dir="ltr"
      className="mx-auto min-h-120 w-full max-w-[390px] overflow-hidden rounded-md border border-line bg-surface p-4 text-sm"
    >
      {current === undefined ? (
        <>
          <p className="m-0 mb-2 text-base font-semibold">{t('drawer')}</p>
          {items.map((item) =>
            item.look === 'link' ? (
              <span key={item.id} className={ROW}>
                {item.name}
              </span>
            ) : (
              <button
                key={item.id}
                type="button"
                className={`${ROW} cursor-pointer focus-visible:outline-2 focus-visible:outline-focus`}
                onClick={() => {
                  setLevel(item.id);
                  setUnfolded(item.sections[0]?.id ?? null);
                }}
              >
                {item.name}
                <Icon name="chevron-right" mirror={false} />
              </button>
            ),
          )}
          <span className="flex min-h-11 items-center pt-2 font-medium text-link">
            {t('browse')}
          </span>
        </>
      ) : (
        <>
          <button
            type="button"
            aria-label={t('back')}
            className="flex min-h-11 cursor-pointer items-center gap-2 text-base font-semibold focus-visible:outline-2 focus-visible:outline-focus"
            onClick={() => setLevel(null)}
          >
            <Icon name="chevron-left" mirror={false} />
            {current.name}
          </button>
          {current.goes ? (
            <span className={`${ROW} font-medium text-link`}>
              {t('see-all', { name: current.name })}
            </span>
          ) : null}
          {current.look === 'tiles' ? (
            <div className="py-3">
              <Tiles lines={current.sections[0]?.lines ?? []} />
            </div>
          ) : current.look === 'list' ? (
            <Lines lines={current.sections[0]?.lines ?? []} />
          ) : (
            current.sections.map((section) => (
              <div key={section.id}>
                <button
                  type="button"
                  aria-expanded={unfolded === section.id}
                  className={`${ROW} cursor-pointer focus-visible:outline-2 focus-visible:outline-focus`}
                  onClick={() => setUnfolded(unfolded === section.id ? null : section.id)}
                >
                  {section.title}
                  <Icon name={unfolded === section.id ? 'chevron-up' : 'chevron-down'} />
                </button>
                {unfolded === section.id ? (
                  <div className="ps-4">
                    <Lines lines={section.lines} />
                    {section.all ? (
                      <span className={`${ROW} font-medium text-link`}>
                        {t('see-all', { name: section.title })}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))
          )}
          {current.banner === null ? null : <Banner banner={current.banner} className="pt-4" />}
        </>
      )}
    </div>
  );
}

const Lines = ({ lines }: { readonly lines: readonly Line[] }) =>
  lines.map((line) => (
    <span key={line.id} className={ROW}>
      <span className="line-clamp-2">{line.name}</span>
    </span>
  ));
