'use client';

import {
  RING_TONES,
  RING_VOLUMES,
  SegmentedControl,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingsSection,
  SettingSwitch,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { AlertsForm, type AlertsFields } from './alerts-form.tsx';
import { PushDeliverySection } from './push-delivery.tsx';
import type { PushDelivery } from './push-delivery-types.ts';
import {
  COUNTER_SCREEN_CODE,
  FIRST_CODE,
  LATER_CODE,
  NUMBER_BOUNDS,
  OFF,
  ON,
  ORDER_ALERTS_CODES,
  ORDER_ALERTS_PATH,
  OUTSIDE_CODE,
  PHONE_CODE,
  REPEAT_CODE,
  SELLER_OFF_CODE,
  SILENCE_CODE,
  TONE_CODE,
  VOLUME_CODE,
  type AlertsAnswer,
} from './types.ts';

const P = 'order-alerts-settings';
/** The ring a changed control has, as the other setting controls draw it themselves. */
const CHANGED_RING = 'outline-2 outline-offset-2 outline-attention-solid';

/**
 * Settings › Orders › Order alerts (panel sound design, section 9): the sound of a new order in
 * every shop. Its sound, volume and repeats hold for a shop that chose nothing itself; the rhythm,
 * the silence and whether a shop may switch the sound off are set here only.
 */
export function OrderAlertsPanel({
  initial,
  canManage,
  csrfToken,
  acceptanceHref,
  delivery,
}: {
  readonly initial: AlertsAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
  /** The Order acceptance settings, where the reminder's time is; null without access to them. */
  readonly acceptanceHref: string | null;
  /** How phone notifications go; null when it could not be read. */
  readonly delivery: PushDelivery | null;
}) {
  const t = useTranslations(P);
  const shown = (code: string, value: string): string => {
    if (code === TONE_CODE) return t(`tone.${value}`);
    if (code === VOLUME_CODE) return t(`volume.${value}`);
    if (code in NUMBER_BOUNDS) return t(code === SILENCE_CODE ? 'minutes' : 'seconds', { value });
    return t(value === ON ? 'on' : 'off');
  };

  const switchRow = (form: AlertsFields, code: string) => (
    <SettingRow {...form.row(code)}>
      <SettingSwitch
        checked={form.value(code) === ON}
        onCheckedChange={(on) => form.set(code, on ? ON : OFF)}
        onText={t('on')}
        offText={t('off')}
      />
    </SettingRow>
  );
  const numberRow = (form: AlertsFields, code: string) => (
    <SettingRow {...form.row(code)}>
      <SettingInput
        name={code}
        dir="ltr"
        autoComplete="off"
        inputMode="numeric"
        maxLength={2}
        className="md:max-w-32"
        value={form.value(code)}
        onChange={(event) => form.set(code, event.target.value)}
        onBlur={() => form.touch(code)}
      />
    </SettingRow>
  );

  return (
    <AlertsForm
      page={P}
      path={ORDER_ALERTS_PATH}
      codes={ORDER_ALERTS_CODES}
      initial={initial}
      canManage={canManage}
      csrfToken={csrfToken}
      shown={shown}
    >
      {(form) => (
        <>
          <SettingsSection title={t('section.shops')} description={t('section.shops-help')}>
            <SettingRow {...form.row(TONE_CODE)}>
              <SettingSelect
                name={TONE_CODE}
                className="md:max-w-64"
                value={form.value(TONE_CODE)}
                onChange={(event) => form.set(TONE_CODE, event.target.value)}
                options={RING_TONES.map((tone) => ({ value: tone, label: t(`tone.${tone}`) }))}
              />
            </SettingRow>
            <SettingRow {...form.row(VOLUME_CODE)} group>
              <SegmentedControl
                label={t(`field.${VOLUME_CODE}.label`)}
                touch
                value={form.value(VOLUME_CODE)}
                disabled={form.disabled}
                className={form.row(VOLUME_CODE).changed ? CHANGED_RING : undefined}
                options={RING_VOLUMES.map((volume) => ({
                  value: volume,
                  label: t(`volume.${volume}`),
                }))}
                onChange={(volume) => form.set(VOLUME_CODE, volume)}
              />
            </SettingRow>
            {switchRow(form, REPEAT_CODE)}
          </SettingsSection>
          <SettingsSection title={t('section.limits')} description={t('section.limits-help')}>
            {numberRow(form, FIRST_CODE)}
            {numberRow(form, LATER_CODE)}
            {numberRow(form, SILENCE_CODE)}
            {switchRow(form, OUTSIDE_CODE)}
            {switchRow(form, SELLER_OFF_CODE)}
            {switchRow(form, COUNTER_SCREEN_CODE)}
            {switchRow(form, PHONE_CODE)}
            <SettingRow plain label={t('reminder.label')} help={t('reminder.help')}>
              {acceptanceHref === null ? (
                <span className="text-sm text-fg-muted">{t('reminder.place')}</span>
              ) : (
                <a
                  href={acceptanceHref}
                  className="text-sm font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {t('reminder.link')}
                </a>
              )}
            </SettingRow>
          </SettingsSection>
          <PushDeliverySection delivery={delivery} />
        </>
      )}
    </AlertsForm>
  );
}
