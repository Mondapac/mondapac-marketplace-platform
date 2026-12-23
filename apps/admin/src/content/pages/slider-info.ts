import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import type { PageDetail, Placement } from './page-types.ts';

export const SLIDERS_API_PATH = 'storefront/admin/sliders';
export const MAX_SLIDERS_PER_PAGE = 6;

/** A row of `GET storefront/admin/sliders` as far as the page editor reads it. */
export interface SliderListItem {
  readonly id: string;
  readonly name: string;
  readonly view: string;
  readonly status: string;
  readonly slides: { readonly total: number; readonly live: number };
}

const STATUSES = ['draft', 'published', 'changed', 'paused'] as const;
export type SliderStatus = (typeof STATUSES)[number];

/** Why buyers see nothing of a slider now; the key of its words. */
export type SliderNotShown = 'draft' | 'paused' | 'empty' | 'missing';

/** What the page editor says about one slider module of the draft. */
export interface SliderRowInfo {
  readonly name: string | null;
  readonly view: string | null;
  readonly status: SliderStatus | null;
  readonly slides: { readonly total: number; readonly live: number } | null;
  readonly reason: SliderNotShown | null;
}

export function sliderInfoOf(item: SliderListItem): SliderRowInfo {
  const status = STATUSES.find((known) => known === item.status) ?? null;
  const reason =
    status === 'draft' || status === 'paused' ? status : item.slides.live === 0 ? 'empty' : null;
  return { name: item.name, view: item.view, status, slides: item.slides, reason };
}

const MISSING: SliderRowInfo = {
  name: null,
  view: null,
  status: null,
  slides: null,
  reason: 'missing',
};

/** The slider a module holds, or null for any other module. */
export const sliderIdOf = (placement: Placement): string | null =>
  placement.module === 'slider' && typeof placement.config.sliderId === 'string'
    ? placement.config.sliderId
    : null;

/** The slider ids of a page draft. */
export const sliderIdsOf = (page: PageDetail): readonly string[] => [
  ...new Set(
    Object.values(page.draft.placements)
      .flat()
      .flatMap((placement) => sliderIdOf(placement) ?? []),
  ),
];

/** The sliders of the library, all of them (a Market has at most 100); null: the read failed. */
export async function readSliders(): Promise<readonly SliderListItem[] | null> {
  const result = await callApi<{ items: SliderListItem[] }>('GET', SLIDERS_API_PATH);
  return result.ok ? result.body.items : null;
}

/**
 * Name, state and live slides of every slider the draft holds. Without the read key nothing is
 * asked and the rows stay plain; a failed read leaves them plain too.
 */
export function useSliderInfo(
  page: PageDetail,
  enabled: boolean,
): ReadonlyMap<string, SliderRowInfo> {
  const [info, setInfo] = useState<ReadonlyMap<string, SliderRowInfo>>(new Map());
  const wanted = sliderIdsOf(page).join(',');
  useEffect(() => {
    if (!enabled || wanted === '') return;
    let current = true;
    void readSliders().then((items) => {
      if (!current || items === null) return;
      setInfo(
        new Map(
          wanted.split(',').map((id) => {
            const item = items.find((one) => one.id === id);
            return [id, item === undefined ? MISSING : sliderInfoOf(item)];
          }),
        ),
      );
    });
    return () => {
      current = false;
    };
  }, [enabled, wanted]);
  return info;
}

/** Whether buyers have this module on the page now: its switch off in the draft waits for Publish. */
export const isShownOnSite = (page: PageDetail, placementId: string): boolean =>
  Object.values(page.published?.placements ?? {})
    .flat()
    .some((placement) => placement.id === placementId && placement.enabled);
