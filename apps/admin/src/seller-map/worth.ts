// "Worth a look" (design v3, section 7): at most three lines, each from a fixed rule over figures the
// server already gave this session. Pure; no model has a part in it.

import type { KpiSelection } from '../dashboard/kpi-range.ts';
import type { MapPlace } from './place.ts';
import type { LngLat, MapCoverage, MapTotals } from './types.ts';

/** Fewer quiet sellers in one place than this is chance, not a pattern. */
export const MIN_QUIET = 3;

export type WorthLine =
  | {
      readonly kind: 'quiet';
      readonly count: number;
      readonly name: string;
      /** Where the button goes: a level, a postcode, or a point of the picture. */
      readonly target:
        { readonly place: MapPlace } | { readonly postcode: string } | { readonly centre: LngLat };
    }
  | { readonly kind: 'far'; readonly count: number }
  | { readonly kind: 'waiting'; readonly count: number };

type Quiet = Extract<WorthLine, { kind: 'quiet' }>;

/** The place with the most approved sellers without an order in the period. */
function quietest({ scope, rowKind, rows, postcodes }: MapTotals): Quiet | null {
  const places: readonly (Quiet | null)[] =
    rowKind === null
      ? (postcodes ?? []).map(({ postcode, counts }) => ({
          kind: 'quiet',
          count: counts.notSelling ?? 0,
          name: postcode,
          target: { postcode },
        }))
      : rows.map(({ kind, code, name, centre, counts }) => {
          if (code === null || kind === 'outside') return null;
          const target =
            kind === 'region'
              ? { place: { region: code, area: null } }
              : kind === 'area'
                ? { place: { region: scope.region, area: code } }
                : centre === null
                  ? null
                  : { centre };
          return target === null
            ? null
            : { kind: 'quiet', count: counts.notSelling ?? 0, name: name ?? code, target };
        });
  return places.reduce<Quiet | null>(
    (most, one) =>
      one !== null && one.count >= MIN_QUIET && one.count > (most?.count ?? 0) ? one : most,
    null,
  );
}

/**
 * The lines, in a fixed order. `coverage` null: not a service area, or not for this session. A day is
 * too short to call a seller quiet, so a single day has no such line.
 */
export function worthALook(
  totals: MapTotals,
  coverage: MapCoverage | null,
  period: KpiSelection,
): readonly WorthLine[] {
  const oneDay = period.id === 'today' || (period.id === 'custom' && period.from === period.to);
  const quiet = totals.selling === 'known' && !oneDay ? quietest(totals) : null;
  const far = coverage?.bands.far ?? 0;
  const { waiting } = totals.total.counts;
  return [
    ...(quiet === null ? [] : [quiet]),
    ...(far === 0 ? [] : [{ kind: 'far' as const, count: far }]),
    ...(waiting === 0 ? [] : [{ kind: 'waiting' as const, count: waiting }]),
  ];
}
