// The circles of the seller map (design v3, sections 3 and 5): one per state, service area or
// postcode, joined where they touch. Pure. Joining follows the zoom only, so moving the map never
// changes a circle.

import { MAX_ZOOM, scaleAt, toLngLat, toWorld, type View, type World } from './geo.ts';
import type { Counts, LngLat, MapTotals, SellingState } from './types.ts';
import { sellersOf } from './types.ts';

export interface Spot {
  readonly kind: 'region' | 'area' | 'council' | 'postcode';
  readonly code: string;
  readonly name: string;
  readonly at: World;
  readonly counts: Counts;
  /** A postcode outside every service area, on a level above the areas: a dashed ring. */
  readonly outside: boolean;
}

export interface Circle {
  /** The code of its largest member: it keeps its element, and the focus, when it splits. */
  readonly key: string;
  readonly members: readonly Spot[];
  readonly at: World;
  readonly counts: Counts;
  readonly sellers: number;
  readonly radius: number;
}

const spot = (
  kind: Spot['kind'],
  code: string,
  name: string,
  centre: LngLat | null,
  counts: Counts,
  outside = false,
): Spot[] =>
  centre === null || sellersOf(counts) === 0
    ? []
    : [{ kind, code, name, at: toWorld(centre), counts, outside }];

/**
 * What a level draws: its rows, and beside service areas the postcodes outside every one (a region
 * already counts them); of an area its postcodes, or
 * the councils for a viewer who may not see a postcode.
 */
export function spotsOf({ scope, rowKind, rows, postcodes }: MapTotals): readonly Spot[] {
  const byPostcode = (postcodes ?? []).flatMap(({ postcode, centre, counts }) =>
    spot('postcode', postcode, postcode, centre, counts, scope.level !== 'area'),
  );
  if (scope.level === 'area' && postcodes !== null) return byPostcode;
  return [
    ...rows.flatMap(({ kind, code, name, centre, counts }) =>
      kind === 'outside' || code === null ? [] : spot(kind, code, name ?? code, centre, counts),
    ),
    ...(rowKind === 'area' ? byPostcode : []),
  ];
}

/** The ring, by the number of sellers, as the design draws it; a very large number stops growing. */
export const radiusOf = (sellers: number): number =>
  Math.min(44, Math.max(11, 5.6 + 3.1 * Math.sqrt(sellers)));

/** Pixels: a letter of a name on average, its line, and its distance from the ring. */
const LETTER = 7;
const LINE = 20;
export const NAME_GAP = 5;

/**
 * The circles whose name has room under them, by key: larger circles first, and no name over
 * another name or another circle. Every name stays in the circle's own words and in the table.
 */
export function namesWithRoom(
  circles: readonly {
    readonly key: string;
    readonly name: string | null;
    readonly x: number;
    readonly y: number;
    readonly radius: number;
  }[],
): ReadonlySet<string> {
  const named = new Set<string>();
  const taken = circles.map(({ key, x, y, radius }) => ({
    key,
    left: x - radius,
    right: x + radius,
    top: y - radius,
    bottom: y + radius,
  }));
  for (const { key, name, x, y, radius } of [...circles].sort((a, b) => b.radius - a.radius)) {
    if (name === null) continue;
    const half = (name.length * LETTER) / 2;
    const top = y + radius + NAME_GAP;
    const box = { key, left: x - half, right: x + half, top, bottom: top + LINE };
    const free = taken.every(
      (one) =>
        one.key === key ||
        one.right <= box.left ||
        one.left >= box.right ||
        one.bottom <= box.top ||
        one.top >= box.bottom,
    );
    if (!free) continue;
    taken.push(box);
    named.add(key);
  }
  return named;
}

const sum = (a: number | null, b: number | null): number | null =>
  a === null || b === null ? null : a + b;

function addCounts(all: readonly Counts[]): Counts {
  return all.reduce((a, b) => ({
    approved: a.approved + b.approved,
    selling: sum(a.selling, b.selling),
    notSelling: sum(a.notSelling, b.notSelling),
    waiting: a.waiting + b.waiting,
    suspended: a.suspended + b.suspended,
    orders: sum(a.orders, b.orders),
    sellingRateBp: null,
  }));
}

function circleOf(members: readonly Spot[]): Circle {
  const counts = addCounts(members.map((member) => member.counts));
  const sellers = sellersOf(counts);
  let [x, y] = [0, 0];
  for (const member of members) {
    const share = sellersOf(member.counts) / sellers;
    x += member.at[0] * share;
    y += member.at[1] * share;
  }
  const [largest] = members;
  return {
    key: `${largest!.kind}:${largest!.code}`,
    members,
    at: [x, y],
    counts,
    sellers,
    radius: radiusOf(sellers),
  };
}

const bySize = (a: Spot, b: Spot): number =>
  sellersOf(b.counts) - sellersOf(a.counts) || (a.code < b.code ? -1 : 1);

/**
 * The circles of a zoom: any two that touch become one, until none do. `reach` is the least half
 * width of a circle: half of a finger's 44 pixels on a touch screen.
 */
export function joinCircles(
  spots: readonly Spot[],
  zoom: number,
  reach: number,
): readonly Circle[] {
  const scale = scaleAt(zoom);
  const room = ({ radius }: Circle): number => Math.max(reach, radius + 1.5);
  let circles = [...spots].sort(bySize).map((one) => circleOf([one]));
  for (let joined = true; joined;) {
    joined = false;
    const next: Circle[] = [];
    for (const circle of circles) {
      const near = next.findIndex(
        (other) =>
          Math.hypot(circle.at[0] - other.at[0], circle.at[1] - other.at[1]) * scale <
          room(circle) + room(other),
      );
      if (near < 0) next.push(circle);
      else {
        next[near] = circleOf([...next[near]!.members, ...circle.members].sort(bySize));
        joined = true;
      }
    }
    circles = next;
  }
  return circles;
}

/** The nearest view in which a joined circle falls apart; null when it does not at suburb size. */
export function splitView(circle: Circle, view: View, reach: number): View | null {
  const lngs = circle.members.map(({ at }) => at[0]);
  const lats = circle.members.map(({ at }) => at[1]);
  for (let zoom = Math.floor(view.zoom * 2) / 2 + 0.5; zoom <= MAX_ZOOM; zoom += 0.5) {
    if (joinCircles(circle.members, zoom, reach).length > 1) {
      const middle: World = [
        (Math.min(...lngs) + Math.max(...lngs)) / 2,
        (Math.min(...lats) + Math.max(...lats)) / 2,
      ];
      return { zoom, centre: toLngLat(middle) };
    }
  }
  return null;
}

export type Tone = 'selling' | 'not-selling' | 'approved' | 'waiting' | 'suspended';

/** The statuses of a figure in the order of the ring and the legend, the empty ones too. */
export function shares(
  counts: Counts,
  selling: SellingState,
): readonly { readonly tone: Tone; readonly count: number }[] {
  return [
    ...(selling === 'known'
      ? [
          { tone: 'selling' as const, count: counts.selling ?? 0 },
          { tone: 'not-selling' as const, count: counts.notSelling ?? 0 },
        ]
      : [{ tone: 'approved' as const, count: counts.approved }]),
    { tone: 'waiting' as const, count: counts.waiting },
    { tone: 'suspended' as const, count: counts.suspended },
  ];
}
