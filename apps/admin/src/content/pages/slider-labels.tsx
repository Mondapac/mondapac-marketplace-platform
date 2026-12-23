import { Badge, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { SliderRowInfo, SliderStatus } from './slider-info.ts';

const TONE: Readonly<Record<SliderStatus, BadgeTone>> = {
  published: 'success',
  changed: 'info',
  draft: 'attention',
  paused: 'neutral',
};

export function SliderStatusBadge({ status }: { readonly status: SliderStatus }) {
  const t = useTranslations('content.pages.editor.slider-status');
  return <Badge tone={TONE[status]}>{t(status)}</Badge>;
}

const VIEWS = ['hero', 'peek', 'cards'] as const;

/** "Hero, 6 slides, 4 live now"; a view this panel does not know yet is a "Slider". */
export function useSliderFacts(): (info: Pick<SliderRowInfo, 'view' | 'slides'>) => string {
  const t = useTranslations('content.pages.editor.slider-row');
  return ({ view, slides }) => {
    const known = VIEWS.find((entry) => entry === view);
    return slides === null
      ? ''
      : t('facts', { view: known === undefined ? t('other-view') : t(known), ...slides });
  };
}
