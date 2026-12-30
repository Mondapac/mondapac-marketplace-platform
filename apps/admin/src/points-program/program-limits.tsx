'use client';

import { useTranslations } from 'next-intl';
import type { LimitWords } from '../limits/types.ts';
import { useLimits } from '../limits/use-limits.tsx';
import { POINTS_LIMIT_ACTIONS, POINTS_LIMITS_PATH } from './types.ts';

const GROUPS = [
  {
    key: 'rewards',
    settings: ['max-reward', 'max-return', 'min-delivery-points', 'min-plan-month-points'],
  },
  {
    key: 'corrections',
    settings: ['correction-buyer-month', 'correction-staff-month', 'correction-max'],
  },
] as const;

/** Within what the program is published and points are corrected by hand; each limit is changed on its own. */
export function ProgramLimits({
  publisher,
  csrfToken,
}: {
  readonly publisher: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('points-program.limits');
  const { section, overlay } = useLimits({
    title: t('title'),
    description: t('description'),
    wordsOf: (setting: string): LimitWords =>
      // A limit this panel does not know yet is shown by its code, never hidden.
      t.has(`setting.${setting}.name`)
        ? { name: t(`setting.${setting}.name`), help: t(`setting.${setting}.help`) }
        : { name: setting, help: '' },
    groups: GROUPS.map(({ key, settings }) => ({ title: t(`group.${key}`), settings })),
    path: POINTS_LIMITS_PATH,
    actions: POINTS_LIMIT_ACTIONS,
    canManage: publisher,
    csrfToken,
  });
  return (
    <>
      {section}
      {overlay}
    </>
  );
}
