'use client';

import { useEffect, useState } from 'react';
import type {
  AreaOutline,
  AreaShape,
  DeliveryLocatorSource,
  MapBounds,
} from '../storefront/types.ts';
import { fetchAreaOutline, joinedShape, paddedBounds } from './area-outline.ts';
import { joinedNames } from './open-areas.ts';

export interface AreaOnMap {
  /** The outline as read; null before it is read, when it failed, and without the API. */
  readonly outline: AreaOutline | null;
  readonly failed: boolean;
  readonly boundary: AreaShape;
  readonly bounds: MapBounds;
  /** The open areas' names: the outline's once read, else the page's; null when neither says. */
  readonly areaName: string | null;
}

/**
 * The areas open for delivery as a map shows them: with the API on, their real outline (read when
 * the map is first `open`); otherwise the source's own sample shape.
 */
export function useAreaOutline(
  source: DeliveryLocatorSource,
  open: boolean,
  locale: string,
): AreaOnMap {
  const [outline, setOutline] = useState<AreaOutline | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open || !source.outlineFromApi || outline !== null) return;
    let current = true;
    setFailed(false);
    void fetchAreaOutline().then((answer) => {
      if (!current) return;
      if (answer === null) setFailed(true);
      else setOutline(answer);
    });
    return () => {
      current = false;
    };
  }, [open, source.outlineFromApi, outline]);
  const shown = source.outlineFromApi ? (outline === null ? [] : joinedShape(outline)) : null;
  return {
    outline,
    failed,
    boundary: shown ?? source.area.boundary,
    bounds: outline?.bounds ? paddedBounds(outline.bounds) : source.bounds,
    areaName: (outline && joinedNames(outline.areas, locale)) ?? source.area.name,
  };
}
