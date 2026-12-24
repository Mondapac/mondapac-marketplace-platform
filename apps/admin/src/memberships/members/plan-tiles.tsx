'use client';

import { useTranslations } from 'next-intl';
import { byRank } from '../builder/types.ts';
import type { Filters, ProgramOption } from './types.ts';
import { useMemberText } from './use-member-text.ts';

/** More than this and the tiles would push the list off the screen; the filters have them all. */
const TILES_MAX = 8;

/** How many members each level has, by the way they got it. A tile filters the list to them. */
export function PlanTiles({
  programs,
  filters,
  onChoose,
}: {
  readonly programs: readonly ProgramOption[];
  readonly filters: Filters;
  /** The filters of the tile pressed; none when it was on already. */
  readonly onChoose: (filters: Filters) => void;
}) {
  const t = useTranslations('memberships.members');
  const text = useMemberText();
  const tiles = programs
    .flatMap((program) =>
      byRank(program.plans).flatMap((plan) =>
        plan.members
          .filter(({ count }) => count > 0)
          .map(({ source, count }) => ({ plan, source, count })),
      ),
    )
    .slice(0, TILES_MAX);
  if (tiles.length === 0) return null;
  return (
    <ul
      aria-label={t('tiles')}
      className="flex gap-3 overflow-x-auto sm:grid sm:grid-cols-3 lg:grid-cols-4"
    >
      {tiles.map(({ plan, source, count }) => {
        const on = filters.planId === plan.id && filters.source === source;
        return (
          <li
            key={`${plan.id}:${source}`}
            className="flex min-w-36 shrink-0 max-sm:max-w-44 sm:min-w-0"
          >
            <button
              type="button"
              aria-pressed={on}
              onClick={() => onChoose(on ? {} : { planId: plan.id, source })}
              className={`flex w-full min-w-0 cursor-pointer flex-col gap-1 rounded-lg border p-3 text-start focus-visible:outline-2 focus-visible:outline-focus sm:p-4 ${
                on ? 'border-info-border bg-info-bg' : 'border-line bg-surface hover:bg-muted'
              }`}
            >
              <span className="text-sm font-medium wrap-anywhere text-fg-secondary">
                {text.planWay(plan.name, source)}
              </span>
              <span className="text-xl font-semibold tabular-nums text-fg">
                {text.number(count)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
