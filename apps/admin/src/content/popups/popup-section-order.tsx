'use client';

import { TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { EditorCard, type PopupSectionProps } from './popup-fields.tsx';
import { PRIORITY_MAX, PRIORITY_MIN } from './popup-types.ts';

/** Which popup shows first when several fit one page. */
export function PopupOrderSection({ form, errorOf, change }: PopupSectionProps) {
  const t = useTranslations('content.popups.editor');
  return (
    <EditorCard section="order" title={t('section.order')} intro={t('order-intro')}>
      <TextField
        label={t('priority')}
        inputMode="numeric"
        value={form.priority}
        error={errorOf('priority')}
        help={t('priority-help', { min: PRIORITY_MIN, max: PRIORITY_MAX })}
        onChange={(event) => change({ priority: event.target.value }, 'priority')}
      />
    </EditorCard>
  );
}
