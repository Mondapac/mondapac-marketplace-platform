'use client';

import { SegmentedControl, SettingRow, SettingsSection } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { LookDraft } from './look-form.ts';
import {
  CORNER_STYLES,
  RADII,
  TEXT_SIZES,
  type CornerStyle,
  type LookAnswer,
  type TextSize,
} from './look-types.ts';

const P = 'appearance-settings.shape';

/** The Shape card (design v2 §6): corner roundness and the base text size, three or two fixed steps. */
export function ShapeCard({
  saved,
  draft,
  setDraft,
  canManage,
}: {
  readonly saved: LookAnswer;
  readonly draft: LookDraft;
  readonly setDraft: (patch: (d: LookDraft) => LookDraft) => void;
  readonly canManage: boolean;
}) {
  const t = useTranslations(P);
  return (
    <SettingsSection title={t('title')} description={t('intro')}>
      <SettingRow
        settingId="corners"
        label={t('corners.label')}
        help={t('corners.help', {
          card: RADII[draft.corners].card,
          tile: RADII[draft.corners].tile,
          hero: RADII[draft.corners].hero,
        })}
        group
        changed={draft.corners !== saved.corners}
        disabled={!canManage}
      >
        <SegmentedControl
          label={t('corners.label')}
          value={draft.corners}
          disabled={!canManage}
          options={CORNER_STYLES.map((value) => ({ value, label: t(`corners.${value}`) }))}
          onChange={(value) => setDraft((d) => ({ ...d, corners: value as CornerStyle }))}
        />
      </SettingRow>
      <SettingRow
        settingId="textSize"
        label={t('text-size.label')}
        help={t('text-size.help')}
        group
        changed={draft.textSize !== saved.textSize}
        disabled={!canManage}
      >
        <SegmentedControl
          label={t('text-size.label')}
          value={draft.textSize}
          disabled={!canManage}
          options={TEXT_SIZES.map((value) => ({ value, label: t(`text-size.${value}`) }))}
          onChange={(value) => setDraft((d) => ({ ...d, textSize: value as TextSize }))}
        />
      </SettingRow>
    </SettingsSection>
  );
}
