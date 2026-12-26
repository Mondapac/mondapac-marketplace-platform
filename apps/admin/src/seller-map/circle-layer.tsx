'use client';

import { useLocale, useTranslations } from 'next-intl';
import { numberFormat } from '../shared/intl.ts';
import { NAME_GAP, namesWithRoom, shares, type Circle, type Tone } from './circles.ts';
import { project, type Size, type View } from './geo.ts';
import type { PaintTone } from './layers.ts';
import { PaintedCircle } from './paint-layer.tsx';
import type { SellingState } from './types.ts';

/** The colour of each status, on the ring and in the legend. */
export const TONE_COLOUR: Record<Tone, string> = {
  selling: 'var(--seller-map-selling)',
  'not-selling': 'var(--seller-map-not-selling)',
  approved: 'var(--seller-map-approved)',
  waiting: 'var(--seller-map-waiting)',
  suspended: 'var(--seller-map-suspended)',
};

/** A status as a dot: waiting is a ring, so that it reads without its colour. */
export function StatusDot({
  tone,
  className = '',
}: {
  readonly tone: Tone;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`size-2.5 shrink-0 rounded-full ${className}`}
      style={
        tone === 'waiting'
          ? { border: `2px solid ${TONE_COLOUR[tone]}` }
          : { background: TONE_COLOUR[tone] }
      }
    />
  );
}
const RING = 3.6;
/** The waiting part of the ring is thinner, so that it reads without its colour. */
const THIN = 0.45;
const HALO = 2.5;
const GAP = 1.6;

/** The ring: one arc per status, in the order of the legend. */
function Ring({ circle, selling }: { readonly circle: Circle; readonly selling: SellingState }) {
  const parts = shares(circle.counts, selling).filter(({ count }) => count > 0);
  const middle = circle.radius - RING / 2;
  const around = 2 * Math.PI * middle;
  const gap = parts.length > 1 ? GAP : 0;
  const arcs = parts.map(({ tone, count }, index) => ({
    tone,
    length: (around * count) / circle.sellers,
    from:
      (around * parts.slice(0, index).reduce((sum, part) => sum + part.count, 0)) / circle.sellers,
  }));
  return arcs.map(({ tone, length, from }) => (
    <circle
      key={tone}
      r={middle}
      fill="none"
      style={{ stroke: TONE_COLOUR[tone] }}
      strokeWidth={tone === 'waiting' ? RING * THIN : RING}
      strokeDasharray={`${Math.max(0.5, length - gap)} ${around}`}
      strokeDashoffset={-from}
      transform="rotate(-90)"
    />
  ));
}

export interface CirclePaint {
  readonly toneOf: (codes: readonly string[]) => PaintTone;
  readonly textOf: (codes: readonly string[]) => string;
}

/**
 * The circles as buttons over the picture, largest first in the tab order. One place opens; several
 * joined ones zoom in until they split. Only those in view are there, so Tab never moves the page.
 */
export function CircleLayer({
  circles,
  view,
  size,
  reach,
  selling,
  opened,
  labels,
  postcodeLabel,
  paint,
  onPick,
}: {
  readonly circles: readonly Circle[];
  readonly view: View;
  readonly size: Size;
  /** Half of the least width of a target. */
  readonly reach: number;
  readonly selling: SellingState;
  /** The opened postcode. */
  readonly opened: string | null;
  /** Names of states, service areas and councils under their circles; Mapbox writes its own. */
  readonly labels: boolean;
  /** The Market's own word for a postcode. */
  readonly postcodeLabel: string;
  /** Another colour and words than the status of the sellers: the Sales view. */
  readonly paint: CirclePaint | null;
  readonly onPick: (circle: Circle) => void;
}) {
  const t = useTranslations('analytics.seller-map');
  const locale = useLocale();
  const count = (value: number) => numberFormat(locale, {}).format(value);
  const named = namesWithRoom(
    labels
      ? circles.map(({ key, at, radius, members }) => {
          const [x, y] = project(at, view, size);
          const [first] = members;
          const name = members.length === 1 && first!.kind !== 'postcode' ? first!.name : null;
          return { key, name, x, y, radius };
        })
      : [],
  );
  return circles.map((circle) => {
    const [x, y] = project(circle.at, view, size);
    const edge = Math.max(circle.radius + 6, reach);
    if (x < -edge || y < -edge || x > size.width + edge || y > size.height + edge) return null;
    const [first] = circle.members;
    const single = circle.members.length === 1;
    const place = !single
      ? t('circle.joined', { count: circle.members.length })
      : first!.kind === 'postcode'
        ? t('postcode-title', { label: postcodeLabel, postcode: first!.name })
        : first!.name;
    const parts = shares(circle.counts, selling)
      .filter((part) => part.count > 0)
      .map((part) => `${t(`status.${part.tone}`)} ${count(part.count)}`)
      .join(', ');
    const codes = circle.members.map((member) => member.code);
    const tone = paint?.toneOf(codes) ?? null;
    const label =
      paint === null
        ? t('circle.label', { place, sellers: circle.sellers, parts })
        : t('circle.paint', { place, text: paint.textOf(codes) });
    const isOpen = opened !== null && circle.members.some((member) => member.code === opened);
    const half = circle.radius + 5;
    return (
      <button
        key={circle.key}
        type="button"
        data-circle={codes.join(' ')}
        {...(tone === null ? {} : { 'data-paint': tone })}
        aria-label={label}
        title={label}
        {...(isOpen ? { 'aria-current': 'true' as const } : {})}
        onClick={() => onPick(circle)}
        style={{
          width: 2 * edge,
          height: 2 * edge,
          transform: `translate(${x - edge}px, ${y - edge}px)`,
        }}
        className="absolute start-0 top-0 flex items-center justify-center rounded-full focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-focus"
      >
        <svg
          aria-hidden="true"
          width={2 * half}
          height={2 * half}
          viewBox={`${-half} ${-half} ${2 * half} ${2 * half}`}
          className="shrink-0"
        >
          <circle
            r={circle.radius + HALO / 2}
            className={isOpen ? 'fill-surface stroke-fg' : 'fill-surface stroke-surface'}
            strokeWidth={HALO}
          />
          {circle.members.every((member) => member.outside) ? (
            <circle
              r={circle.radius + 4}
              fill="none"
              className="stroke-fg"
              strokeWidth={1.3}
              strokeDasharray="3 2.5"
            />
          ) : null}
          {tone === null ? (
            <>
              <Ring circle={circle} selling={selling} />
              <text y={4} textAnchor="middle" className="fill-fg text-xs font-bold tabular-nums">
                {count(circle.sellers)}
              </text>
            </>
          ) : (
            <PaintedCircle tone={tone} radius={circle.radius} />
          )}
        </svg>
        {named.has(circle.key) ? (
          <span
            aria-hidden="true"
            style={{ top: edge + circle.radius + NAME_GAP }}
            className="seller-map-label pointer-events-none absolute whitespace-nowrap text-sm font-semibold"
          >
            {first!.name}
          </span>
        ) : null}
      </button>
    );
  });
}
