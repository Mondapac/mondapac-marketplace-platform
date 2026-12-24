'use client';

import { useLocale, useTranslations } from 'next-intl';
import { dayInZone } from '../../shared/format.ts';
import { numberFormat } from '../../shared/intl.ts';
import { shortId } from '../../shared/short-id.ts';
import type { ApiFailure } from '../../api/client.ts';
import { lastInstantOf, type MemberRow } from './types.ts';

/** The words the Members list, its dialogs and the Club card share. */
export function useMemberText() {
  const t = useTranslations('memberships.members');
  const te = useTranslations('memberships.error');
  const locale = useLocale();
  return {
    number: (value: number) => numberFormat(locale, {}).format(value),
    /** "Gold, by orders"; a plan everyone has, or an unknown way, is the plan alone. */
    planWay: (plan: string, source: string | null): string =>
      source !== null && t.has(`way.${source}`) ? t(`way.${source}`, { plan }) : plan,
    source: (source: string): string =>
      t.has(`source.${source}`) ? t(`source.${source}`) : source,
    /** The last day of a plan that ends at this instant. */
    lastDay: (endsAt: string, zone: string): string =>
      dayInZone(lastInstantOf(endsAt), locale, zone),
    nameOf: (row: Pick<MemberRow, 'name' | 'email' | 'audience' | 'memberId'>): string =>
      row.name?.trim() || row.email || t(`unnamed.${row.audience}`, { id: shortId(row.memberId) }),
    /** A refused write in words; the first refused field says more than "some values". */
    problem: (outcome: {
      readonly problem: string;
      readonly details?: ApiFailure['details'];
    }): string => {
      const { problem, details } = outcome;
      const field = details?.fields?.[0];
      if (problem === 'invalid' && field !== undefined) {
        const key = `refused.${field.path}-${field.code}`;
        if (t.has(key)) return t(key);
      }
      if (problem === 'grant-limit')
        return t('refused.grant-limit', { limit: details?.limit ?? 0, used: details?.used ?? 0 });
      if (problem === 'move-undone') return t('refused.move-undone');
      if (problem === 'too-large') return t('refused.too-large', { max: details?.max ?? 0 });
      return te(problem);
    },
  };
}
