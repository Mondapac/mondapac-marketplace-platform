'use client';

import { CheckboxRow, SettingInput, SettingRow, SettingsSection } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { listText } from '../shared/intl.ts';
import { AlertsForm } from './alerts-form.tsx';
import {
  ADMIN_ALERTS_CODES,
  ADMIN_ALERTS_PATH,
  ALERT_KINDS,
  kindsOf,
  RINGS_CODE,
  URGENT_CODE,
  withKind,
  type AlertsAnswer,
} from './types.ts';

const P = 'admin-alerts-settings';

/**
 * Settings › Admins and roles › Admin alerts (panel sound design, section 9): which notifications of this
 * panel are urgent, so that they ring on every admin's device by default, and how many times each
 * rings until it is seen. The rest ring once, only on a device that switched them on.
 */
export function AdminAlertsPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: AlertsAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const locale = useLocale();
  const t = useTranslations(P);
  const router = useRouter();
  const shown = (code: string, value: string): string => {
    if (code !== URGENT_CODE) return value;
    const kinds = kindsOf(value);
    return kinds.length === 0
      ? t('none')
      : listText(
          kinds.map((kind) => t(`kind.${kind}`)),
          locale,
        );
  };
  return (
    <AlertsForm
      page={P}
      path={ADMIN_ALERTS_PATH}
      codes={ADMIN_ALERTS_CODES}
      initial={initial}
      canManage={canManage}
      csrfToken={csrfToken}
      shown={shown}
      // The bell above this page rings by the settings its shell was drawn with.
      onSaved={() => router.refresh()}
    >
      {(form) => (
        <SettingsSection title={t('section.title')} description={t('section.help')}>
          <SettingRow {...form.row(URGENT_CODE)} group>
            <div
              className={`flex flex-col lg:gap-2.5 ${
                form.row(URGENT_CODE).changed
                  ? 'rounded-md outline-2 outline-offset-4 outline-attention-solid'
                  : ''
              }`}
            >
              {ALERT_KINDS.map((kind) => (
                <CheckboxRow
                  key={kind}
                  touch
                  label={t(`kind.${kind}`)}
                  disabled={form.disabled}
                  checked={kindsOf(form.value(URGENT_CODE)).includes(kind)}
                  onChange={(event) =>
                    form.set(
                      URGENT_CODE,
                      withKind(form.value(URGENT_CODE), kind, event.target.checked),
                    )
                  }
                />
              ))}
            </div>
          </SettingRow>
          <SettingRow {...form.row(RINGS_CODE)}>
            <SettingInput
              name={RINGS_CODE}
              dir="ltr"
              autoComplete="off"
              inputMode="numeric"
              maxLength={1}
              className="md:max-w-32"
              value={form.value(RINGS_CODE)}
              onChange={(event) => form.set(RINGS_CODE, event.target.value)}
              onBlur={() => form.touch(RINGS_CODE)}
            />
          </SettingRow>
        </SettingsSection>
      )}
    </AlertsForm>
  );
}
