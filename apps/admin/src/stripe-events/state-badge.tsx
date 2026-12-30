import { Badge, type BadgeTone } from '@mondapac/ui';
import { useEventText } from './use-event-text.ts';

const TONE: Readonly<Record<string, BadgeTone>> = {
  waiting: 'attention',
  failed: 'critical',
  refused: 'neutral',
  done: 'success',
};

/** Waiting, Failed (given up), Refused (it does not fit this market or the order) or Done. */
export function StateBadge({ state }: { readonly state: string }) {
  const text = useEventText();
  return <Badge tone={TONE[state] ?? 'neutral'}>{text.state(state)}</Badge>;
}
