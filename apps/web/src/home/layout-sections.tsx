import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, type CSSProperties, type ReactNode } from 'react';
import type { LayoutPreset, LayoutSection } from '../storefront/page-layout.ts';
import type { HomeSection } from '../storefront/types.ts';
import { SwipeRow } from './swipe-row.tsx';

// The sections and columns of a page (page editor design v5, phase 2, PR 2.2). The layout names
// the modules by placement id; the sections the page's modules were drawn into carry that id
// (`HomeSection.placement`). Reading order is DOM order is column order, on a phone too: columns
// stack in the order they are written, never reordered by CSS.

/** Column shares of each preset, as grid tracks. */
const TRACKS: Readonly<Record<LayoutPreset, readonly number[]>> = {
  one: [1],
  halves: [1, 1],
  'two-thirds-one-third': [2, 1],
  'one-third-two-thirds': [1, 2],
  thirds: [1, 1, 1],
  quarters: [1, 1, 1, 1],
};

interface Props {
  readonly sections: readonly HomeSection[];
  /** Draws some of the page's sections one after another (the page's own section list). */
  readonly draw: (sections: readonly HomeSection[]) => ReactNode;
}

export function LayoutSections({
  layout,
  sections,
  draw,
}: Props & { readonly layout: readonly LayoutSection[] }) {
  const byPlacement = new Map<string, HomeSection[]>();
  for (const section of sections) {
    if (section.placement === undefined) continue;
    byPlacement.set(section.placement, [...(byPlacement.get(section.placement) ?? []), section]);
  }
  const claimed = new Set(layout.flatMap((section) => section.columns.flat()));
  // The slider on top of the home page, and a related row the product page moved into a slot, are
  // not placed by the layout: they come first, as before.
  const loose = sections.filter(
    (section) => section.placement === undefined || !claimed.has(section.placement),
  );
  return (
    <>
      {loose.length === 0 ? null : draw(loose)}
      {layout.map((section) => {
        const columns = section.columns
          .map((ids) => ids.flatMap((id) => byPlacement.get(id) ?? []))
          .map((drawn, index) => ({ drawn, index }))
          .filter((column) => column.drawn.length > 0);
        // A section whose modules drew nothing (switched off, empty, failed to read) leaves no
        // title and no gap.
        if (columns.length === 0) return null;
        return (
          <LayoutBlock key={section.id} section={section} columns={columns.map((c) => c.index)}>
            {columns.map((column) => (
              <div key={column.index} className="pl-col">
                {draw(column.drawn)}
              </div>
            ))}
          </LayoutBlock>
        );
      })}
    </>
  );
}

function LayoutBlock({
  section,
  columns,
  children,
}: {
  readonly section: LayoutSection;
  /** The columns that drew something, by their place in the preset. */
  readonly columns: readonly number[];
  readonly children: ReactNode;
}) {
  const t = useTranslations('home');
  const titleId = useId();
  const tracks = TRACKS[section.preset];
  // An empty column leaves no hole: the rest share the width by their own shares.
  const style = {
    '--pl-tracks': columns.map((index) => `${tracks[index] ?? 1}fr`).join(' '),
  } as CSSProperties;
  const grid = (
    <div className="pl-grid" style={style} data-columns={columns.length}>
      {children}
    </div>
  );
  const swipe = section.onPhones === 'swipe' && columns.length > 1;
  return (
    <section
      className={`pl-section pl-w-${section.width} pl-bg-${section.background} pl-sp-${section.spacing} pl-show-${section.showOn} pl-ph-${section.onPhones}`}
      aria-labelledby={section.title === null ? undefined : titleId}
    >
      {section.title === null ? null : (
        <header className="pl-head">
          <h2 id={titleId}>
            <bdi>{section.title}</bdi>
          </h2>
          {section.seeAll === null ? null : (
            <Link href={section.seeAll} aria-label={t('show-all-of', { title: section.title })}>
              {t('show-all')}
            </Link>
          )}
        </header>
      )}
      {swipe ? <SwipeRow label={section.title ?? undefined}>{grid}</SwipeRow> : grid}
    </section>
  );
}
