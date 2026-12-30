'use client';

import { useEffect, useState } from 'react';
import type { AreaOutline, AreaShape, DeliveryLocatorSource } from '../storefront/types.ts';
import { fetchAreaOutline, joinedShape } from './area-outline.ts';
import { joinedNames } from './open-areas.ts';

export interface AreaOnMap {
  /** The outline as read; null before it is read, when it failed, and without the API. */
  readonly outline: AreaOutline | null;
  readonly boundary: AreaShape;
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
  useEffect(() => {
    if (!open || !source.outlineFromApi || outline !== null) return;
    let current = true;
    void fetchAreaOutline().then((answer) => {
      if (current && answer !== null) setOutline(answer);
    });
    return () => {
      current = false;
    };
  }, [open, source.outlineFromApi, outline]);
  const shown = source.outlineFromApi ? (outline === null ? [] : joinedShape(outline)) : null;
  return {
    outline,
    boundary: shown ?? source.area.boundary,
    areaName: (outline && joinedNames(outline.areas, locale)) ?? source.area.name,
  };
}
