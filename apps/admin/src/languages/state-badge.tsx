import { Badge } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { LanguageState } from './types.ts';

const TONE = { draft: 'neutral', published: 'success', 'turned-off': 'attention' } as const;

/** The state of a language as a label; the text always says it. */
export function LanguageStateBadge({ state }: { readonly state: LanguageState }) {
  const t = useTranslations('languages.state');
  return <Badge tone={TONE[state]}>{t(state)}</Badge>;
}
