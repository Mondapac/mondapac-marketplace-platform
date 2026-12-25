import { useTranslations } from 'next-intl';
import type { ActivityOption } from './types.ts';

/** The words of a business activity by id; one the page could not read is named as such. */
export function useActivityName(activities: readonly ActivityOption[] | null) {
  const t = useTranslations('certificates.types.conditions');
  return (id: string): string => {
    const found = activities?.find((activity) => activity.id === id);
    if (found === undefined) return t('activity-unknown', { id: id.slice(-8) });
    return found.active ? found.name : t('activity-retired', { name: found.name });
  };
}
