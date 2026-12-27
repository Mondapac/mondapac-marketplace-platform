import { Badge, type BadgeTone } from '@mondapac/ui';
import { useDifferenceText } from './use-difference-text.ts';

const TONE: Readonly<Record<string, BadgeTone>> = {
  open: 'critical',
  cleared: 'success',
  closed: 'neutral',
};

/** Open, Cleared (both sides agree again) or Closed (an admin gave a reason). */
export function StatusBadge({ status }: { readonly status: string }) {
  const text = useDifferenceText();
  return <Badge tone={TONE[status] ?? 'neutral'}>{text.status(status)}</Badge>;
}
