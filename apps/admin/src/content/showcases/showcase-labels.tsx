import { Badge, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { isKnownStatus, type ShowcaseStatus } from './showcase-types.ts';

export const STATUS_TONE: Record<ShowcaseStatus, BadgeTone> = {
  live: 'success',
  scheduled: 'info',
  draft: 'attention',
  paused: 'neutral',
  ended: 'neutral',
  archived: 'neutral',
};

/** The status of a showcase as a badge; a status this panel does not know reads "Unknown". */
export function ShowcaseStatusBadge({ status }: { readonly status: string }) {
  const t = useTranslations('content.showcases.status');
  const known = isKnownStatus(status);
  return (
    <Badge tone={known ? STATUS_TONE[status] : 'neutral'}>{t(known ? status : 'unknown')}</Badge>
  );
}
