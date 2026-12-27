'use client';

import { useLocale, useTranslations } from 'next-intl';
import { numberFormat } from '../../shared/intl.ts';
import { shortId } from '../../shared/short-id.ts';
import type { PointsEntry, PointsMember } from './types.ts';

/** The words the list of members, a member's page and the correction share. */
export function usePointsText() {
  const t = useTranslations('points-program.members');
  const te = useTranslations('points-program.members.entry');
  const locale = useLocale();
  const count = (points: string | number) => numberFormat(locale, {}).format(BigInt(points));
  return {
    count,
    /** "+50" or "-20"; zero has no sign. */
    signed: (points: string | number) =>
      numberFormat(locale, { signDisplay: 'exceptZero' }).format(BigInt(points)),
    nameOf: (row: Pick<PointsMember, 'accountId' | 'name' | 'email' | 'closedAt'>): string =>
      row.name?.trim() ||
      row.email ||
      t(row.closedAt === null ? 'unnamed' : 'unnamed-closed', { id: shortId(row.accountId) }),
    /** What moved the points: the way that gave them, the reward they went into, or the kind. */
    entry: (entry: PointsEntry): string => {
      const way =
        entry.shop === true
          ? 'shop'
          : entry.invite
            ? `invite.${entry.invite}`
            : entry.activity && `way.${entry.activity}`;
      if (way !== null && te.has(`activity.${entry.kind}`)) {
        return te(`activity.${entry.kind}`, { way: te.has(way) ? te(way) : te('a-way') });
      }
      // A reward that could not be made gives its points back, as a change of the same kind.
      if (entry.reward !== null && BigInt(entry.availableDelta) > 0n) return te('reward-back');
      if (entry.reward !== null && te.has(`reward.${entry.reward}`)) {
        return te(`reward.${entry.reward}`);
      }
      if (entry.correction !== null) {
        return te(entry.correction.points > 0 ? 'given' : 'taken');
      }
      return te.has(`kind.${entry.kind}`) ? te(`kind.${entry.kind}`) : te('other');
    },
  };
}
