import { Badge, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { POPUP_ATTENTION, isKnownStatus, type PopupStatus } from './popup-types.ts';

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

/**
 * Why a popup needs a person, beside its status: one attention badge per reason (a reason this
 * panel does not know reads "Needs attention"). Nothing when the list is empty.
 */
export function PopupAttentionBadges({ attention }: { readonly attention: readonly string[] }) {
  const t = useTranslations('content.popups.attention');
  if (attention.length === 0) return null;
  return (
    <>
      {attention.map((reason) => (
        <Badge key={reason} tone="attention">
          {t(POPUP_ATTENTION.find((known) => known === reason) ?? 'unknown')}
        </Badge>
      ))}
    </>
  );
}
