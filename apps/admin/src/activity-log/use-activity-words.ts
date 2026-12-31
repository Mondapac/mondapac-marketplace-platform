'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { humanise } from '../roles/role-name.ts';
import { shortId } from '../shared/short-id.ts';
import { isUuid, type ActivityRow } from './types.ts';

/** The name of an area or a module, which the API knows by a code. */
export function useCodeName(): (kind: 'area' | 'module', code: string) => string {
  const areas = useTranslations('code-words.audit-area');
  const modules = useTranslations('activity-log.module');
  return useCallback(
    (kind, code) => {
      if (kind === 'area')
        return areas.has(code as 'money') ? areas(code as 'money') : humanise(code);
      return modules.has(code as 'tax') ? modules(code as 'tax') : humanise(code);
    },
    [areas, modules],
  );
}

/** Who acted, and the line under it: "Sara Ahmadi" and "Staff"; a customer is never named. */
export function useActorWords(): (row: Pick<ActivityRow, 'actor' | 'actingAs'>) => {
  readonly name: string;
  readonly note: string;
} {
  const t = useTranslations('activity-log.actor');
  return useCallback(
    ({ actor, actingAs }) => ({
      name: actor.name ?? t(`${actor.kind}.name`),
      note: actingAs ? t('acting-as') : t(`${actor.kind}.note`),
    }),
    [t],
  );
}

/** A record by its name, else by the end of its id; null for a setting, which has neither. */
export const recordName = ({ id, name }: ActivityRow['target']): string | null =>
  name ?? (isUuid(id) ? shortId(id) : null);
