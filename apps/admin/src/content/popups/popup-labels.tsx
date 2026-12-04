import { Badge, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { isKnownStatus, type PopupStatus } from './popup-types.ts';

export const STATUS_TONE: Record<PopupStatus, BadgeTone> = {
  live: 'success',
  scheduled: 'info',
  pending: 'attention',
  draft: 'attention',
  paused: 'neutral',
  ended: 'neutral',
  archived: 'neutral',
};

/** The status of a popup as a badge; a status this panel does not know reads "Unknown". */
export function PopupStatusBadge({ status }: { readonly status: string }) {
  const t = useTranslations('content.popups.status');
  const known = isKnownStatus(status);
  return (
    <Badge tone={known ? STATUS_TONE[status] : 'neutral'}>{t(known ? status : 'unknown')}</Badge>
  );
}
