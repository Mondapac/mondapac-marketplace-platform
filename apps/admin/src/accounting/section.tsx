'use client';

import {
  DashboardGrid,
  DashboardSlot,
  GridItem,
  KpiCard,
  StatCardSkeleton,
  type GridLayout,
  type GridSpan,
  type IconName,
  type KpiTile,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { RetryError } from '../dashboard/retry-error.tsx';
import type { Widget } from '../dashboard/types.ts';

const LINK = 'inline-flex min-h-11 items-center font-medium text-link underline lg:min-h-0';

/** A part of the page: its heading, links to the full pages beside it, and its content. */
export function Section({
  id,
  title,
  links,
  children,
}: {
  readonly id: string;
  readonly title: ReactNode;
  readonly links?: readonly { readonly href: string; readonly label: string }[];
  readonly children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="min-w-0 break-words text-lg font-semibold text-fg">
          {title}
        </h2>
        {(links ?? []).map(({ href, label }) => (
          <a key={href} href={href} className={`text-sm ${LINK}`}>
            {label}
          </a>
        ))}
      </div>
      {children}
    </section>
  );
}

/** What a tile is before its figure is read. */
export interface TileFrame {
  /** Its label is the text `tile.<id>.label`, its explanation `tile.<id>.means`. */
  readonly id:
    | 'ready'
    | 'waiting'
    | 'in-payouts'
    | 'held'
    | 'blocked'
    | 'needed'
    | 'available'
    | 'on-the-way'
    | 'store-credit'
    | 'open-disputes';
  readonly icon: IconName;
  readonly tile: KpiTile;
  readonly span: GridSpan;
  readonly phoneSpan: 6 | 12;
}

/** What the tile says once it is read: a figure, or in words why there is none. */
export type TileContent = { readonly scope: string; readonly href?: string } & (
  { readonly value: string } | { readonly note: string }
);

/** One figure; without content yet it is its skeleton. */
export function Tile({
  frame: { id, icon, tile },
  content,
}: {
  readonly frame: TileFrame;
  readonly content: TileContent | null;
}) {
  const t = useTranslations('accounting');
  const label = t(`tile.${id}.label`);
  return content === null ? (
    <StatCardSkeleton as="div" icon={icon} label={label} stalledLabel={t('slow')} />
  ) : (
    <KpiCard
      icon={icon}
      tile={tile}
      label={label}
      definition={t(`tile.${id}.means`)}
      definitionLabel={t('what', { label })}
      {...content}
    />
  );
}

export const tileLayout = ({ span, phoneSpan }: TileFrame): GridLayout => ({
  span,
  tabletSpan: span,
  phoneSpan,
  mobileOrder: 'page',
});

/** The tiles of one read, all skeletons or all read. */
export function Tiles({
  tiles,
}: {
  readonly tiles: readonly { readonly frame: TileFrame; readonly content: TileContent | null }[];
}) {
  return (
    <DashboardGrid>
      {tiles.map((one) => (
        <GridItem key={one.frame.id} {...tileLayout(one.frame)}>
          <Tile {...one} />
        </GridItem>
      ))}
    </DashboardGrid>
  );
}

/**
 * One part of the page over its own read: the skeleton under its heading, then the content. A read
 * that failed says so once in place of the tiles, never as a zero. Nothing when the API refused.
 */
export function PartSlot<T>({
  id,
  title,
  source,
  loading,
  failed,
  children,
}: {
  readonly id: string;
  /** The heading while the read runs and when it failed. */
  readonly title: string;
  readonly source: Widget<T> | null | Promise<Widget<T> | null>;
  readonly loading: ReactNode;
  readonly failed: string;
  readonly children: (value: T) => ReactNode;
}) {
  return (
    <DashboardSlot
      source={source}
      fallback={
        <Section id={id} title={title}>
          {loading}
        </Section>
      }
    >
      {(widget) =>
        widget === null ? null : widget.kind === 'error' ? (
          <Section id={id} title={title}>
            <RetryError message={failed} />
          </Section>
        ) : (
          children(widget.value)
        )
      }
    </DashboardSlot>
  );
}
