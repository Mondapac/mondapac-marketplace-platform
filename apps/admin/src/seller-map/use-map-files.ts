'use client';

import { useEffect, useState } from 'react';
import type { Shape } from './geo.ts';
import type { Box } from './types.ts';

// The light shapes of the map (scripts/market-map), from this site: the outline of every region, and
// one file of postcode shapes per region, read when a view needs it.

interface MapFile<P> {
  readonly attribution?: string;
  readonly features: readonly { readonly properties: P; readonly geometry: Shape }[];
}

export interface Outline {
  /** Null in a Market without regions. */
  readonly region: string | null;
  /** Of the region's postcode shapes: says which files a view needs. */
  readonly box: Box;
  readonly shape: Shape;
}
export interface MapOutlines {
  readonly outlines: readonly Outline[];
  readonly attribution: string | null;
}
export interface PostcodeShape {
  readonly postcode: string;
  readonly shape: Shape;
}

const MARKET = /^[A-Z]{2}$/;
const REGION = /^[A-Z0-9]{1,3}$/;
/** The page does not wait longer for a shape: it shows its circles and figures without. */
const FILE_MS = 20_000;
const files = new Map<string, Promise<unknown>>();

/** One file, read once a page; a failed read is asked again. */
function read<P>(path: string): Promise<MapFile<P>> {
  let file = files.get(path);
  if (file === undefined) {
    file = fetch(path, {
      credentials: 'same-origin',
      signal: AbortSignal.timeout(FILE_MS),
    }).then((response) => {
      if (!response.ok) throw new Error('map file');
      return response.json();
    });
    file.catch(() => files.delete(path));
    files.set(path, file);
  }
  return file as Promise<MapFile<P>>;
}

/** The outlines; `null` while they load, and without any when they cannot be read. */
export function useOutlines(marketId: string): MapOutlines | null {
  const [answer, setAnswer] = useState<MapOutlines | null>(null);
  useEffect(() => {
    let current = true;
    const none: MapOutlines = { outlines: [], attribution: null };
    const wanted = MARKET.test(marketId)
      ? read<{ region: string | null; box: Box }>(`/market-map/${marketId}/outline.json`).then(
          (file): MapOutlines => ({
            attribution: file.attribution ?? null,
            outlines: file.features.map(({ properties, geometry }) => ({
              ...properties,
              shape: geometry,
            })),
          }),
        )
      : Promise.resolve(none);
    void wanted
      .catch(() => none)
      .then((next) => {
        if (current) setAnswer(next);
      });
    return () => {
      current = false;
    };
  }, [marketId]);
  return answer;
}

/** The key of a region's file; a Market without regions has one file, `all`. */
export const fileOf = (region: string | null): string => region ?? 'all';

/** The postcode shapes of the files asked for so far, by file. One that fails is empty. */
export function usePostcodeShapes(
  marketId: string,
  wanted: readonly string[],
): ReadonlyMap<string, readonly PostcodeShape[]> {
  const [shapes, setShapes] = useState<ReadonlyMap<string, readonly PostcodeShape[]>>(new Map());
  const key = [...wanted].sort().join(',');
  useEffect(() => {
    let current = true;
    for (const region of key.split(',')) {
      if (!MARKET.test(marketId) || !(region === 'all' || REGION.test(region))) continue;
      read<{ postcode: string }>(`/market-map/${marketId}/${region}.json`).then(
        (file) => {
          if (!current) return;
          setShapes((known) =>
            (known.get(region)?.length ?? 0) > 0
              ? known
              : new Map(known).set(
                  region,
                  file.features.map(({ properties, geometry }) => ({
                    postcode: properties.postcode,
                    shape: geometry,
                  })),
                ),
          );
        },
        () => {
          if (current) {
            setShapes((known) => (known.has(region) ? known : new Map(known).set(region, [])));
          }
        },
      );
    }
    return () => {
      current = false;
    };
  }, [marketId, key]);
  return shapes;
}
