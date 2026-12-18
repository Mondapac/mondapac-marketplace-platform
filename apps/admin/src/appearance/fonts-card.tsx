'use client';

import { Button, SettingRow, SettingSelect, SettingsSection } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { LookDraft } from './look-form.ts';
import { FONT_ROLES, type LookAnswer } from './look-types.ts';

const P = 'appearance-settings.fonts';

/**
 * The Fonts card (design v2 §5): one font per role from the closed list the API sends, never free
 * text. The fonts are served from the shop's own server, so the panel names them and says what each
 * is like; it does not load them for a sample (a register item).
 */
export function FontsCard({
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
  const nameOf = (id: string) => (t.has(`names.${id}`) ? t(`names.${id}`) : id);
  const allDefault = FONT_ROLES.every((role) => draft.fonts[role] === 'default');
  return (
    <SettingsSection title={t('title')} description={t('intro')}>
      {FONT_ROLES.map((role) => {
        const choices = saved.fontChoices[role] ?? ['default'];
        const value = draft.fonts[role] ?? 'default';
        return (
          <SettingRow
            key={role}
            settingId={`font-${role}`}
            label={t(`${role}.label`)}
            help={t(`${role}.help`)}
            changed={value !== (saved.fonts[role] ?? 'default')}
            disabled={!canManage}
          >
            <SettingSelect
              name={`font-${role}`}
              value={choices.includes(value) ? value : 'default'}
              options={choices.map((id) => ({
                value: id,
                label:
                  id === 'default' ? t('default', { name: nameOf(`default-${role}`) }) : nameOf(id),
              }))}
              onChange={(event) => {
                const next = event.target.value;
                if (choices.includes(next)) {
                  setDraft((d) => ({ ...d, fonts: { ...d.fonts, [role]: next } }));
                }
              }}
            />
          </SettingRow>
        );
      })}
      <div className="px-5 py-3">
        <Button
          variant="secondary"
          disabled={!canManage || allDefault}
          onClick={() =>
            setDraft((d) => ({
              ...d,
              fonts: Object.fromEntries(FONT_ROLES.map((role) => [role, 'default'])),
            }))
          }
        >
          {t('reset')}
        </Button>
      </div>
    </SettingsSection>
  );
}
