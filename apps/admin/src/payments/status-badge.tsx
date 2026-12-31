import { Badge, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { known } from '../sellers/format.ts';
import { STATUSES } from './types.ts';

const TONE: Record<string, BadgeTone> = {
  'not-started': 'neutral',
  pending: 'attention',
  enabled: 'success',
  restricted: 'attention',
  rejected: 'critical',
};

/**
 * The status of a connected account as a badge; an unlisted value reads "Unknown". Stripe calls an account
 * that was closed "rejected": it reads "Closed", as in the seller panel.
 */
export function AccountStatusBadge({
  status,
  closed,
}: {
  readonly status: string;
  readonly closed: boolean;
}) {
  const t = useTranslations('payments.accounts');
  if (closed) return <Badge tone="critical">{t('status.closed')}</Badge>;
  const key = known(status, STATUSES);
  return <Badge tone={TONE[key] ?? 'neutral'}>{t(`status.${key}`)}</Badge>;
}

/** A yes/no flag as a badge: `tone` when it is yes, neutral when it is no. */
export function FlagBadge({ on, tone }: { readonly on: boolean; readonly tone: BadgeTone }) {
  const t = useTranslations('payments.accounts');
  return <Badge tone={on ? tone : 'neutral'}>{t(on ? 'yes' : 'no')}</Badge>;
}
