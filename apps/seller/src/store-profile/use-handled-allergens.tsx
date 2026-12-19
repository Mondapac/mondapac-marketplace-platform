'use client';

import { Banner, CheckboxRow, SettingRow, SettingsSection, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  HANDLED_ALLERGENS_PATH,
  STORE_SETTINGS_PATH,
  type StoreSettingsView,
} from './minimum-order.ts';

/** One allergen of the Market's list with its name (`GET catalog/food-vocabulary`). */
export interface AllergenName {
  readonly code: string;
  readonly name: string;
}

type Problem = 'stale' | 'throttled' | 'denied' | 'csrf' | 'invalid' | 'unavailable' | 'unknown';

const ROW_ID = 'setting-handled-allergens';

function problemOf(code: string, status: number): Problem {
  switch (code) {
    case 'conflict.stale':
      return 'stale';
    case 'request.throttled':
      return 'throttled';
    case 'access.denied':
      return 'denied';
    case 'request.csrf':
      return 'csrf';
    case 'validation.failed':
      return 'invalid';
    default:
      return status === 503 || status === 0 ? 'unavailable' : 'unknown';
  }
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((code) => b.includes(code));

/**
 * "Allergens handled on site" of the Store profile page (diet and allergen plan, decision P2): the
 * allergens the kitchen or shop handles, which the platform shows as "May contain" on every fresh
 * product of the seller's own. Its own resource (`PUT sellers/store-settings/handled-allergens`)
 * under the store settings version, saved by the page's one save bar after the minimum order.
 */
export function useHandledAllergens({
  initial,
  allergens,
  csrfToken,
}: {
  /** Null: the member may not read the store settings: no card and nothing to save. */
  readonly initial: StoreSettingsView | null;
  /** The Market's allergen list in list order; null or empty hides the card (not a food Market). */
  readonly allergens: readonly AllergenName[] | null;
  readonly csrfToken: string;
}) {
  const t = useTranslations('store-settings');
  const guarded = useGuardedCall();
  const enabled = initial !== null && allergens !== null && allergens.length > 0;
  const [saved, setSaved] = useState<readonly string[]>(initial?.handledAllergens ?? []);
  const [version, setVersion] = useState(initial?.version ?? 0);
  const [chosen, setChosen] = useState<readonly string[]>(saved);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [retry, setRetry] = useState(60);
  const [saving, setSaving] = useState(false);
  const dirty = enabled && !same(chosen, saved);
  const nameOf = (code: string) => allergens?.find((item) => item.code === code)?.name ?? code;

  /** `expectedVersion`: the version after a save of the same settings just before (the minimum). */
  async function save(expectedVersion?: number): Promise<'saved' | 'failed' | 'stopped'> {
    setProblem(null);
    setSaving(true);
    const order = (allergens ?? []).map((item) => item.code);
    const body = {
      expectedVersion: expectedVersion ?? version,
      handledAllergens: [...chosen].sort((a, b) => order.indexOf(a) - order.indexOf(b)),
    };
    const reply = await guarded<StoreSettingsView>('PUT', HANDLED_ALLERGENS_PATH, body, csrfToken);
    setSaving(false);
    if (reply.ok) {
      const list = reply.body.handledAllergens ?? body.handledAllergens;
      setSaved(list);
      setChosen(list);
      setVersion(reply.body.version);
      toast.success(t('saved'));
      return 'saved';
    }
    if (isStepUpCancelled(reply)) return 'stopped';
    if (reply.failure.status === 401) {
      window.location.assign('/session-ended');
      return 'stopped';
    }
    const next = problemOf(reply.failure.code, reply.failure.status);
    if (next === 'stale') {
      // Show what is saved now; the ticks stay as the seller left them.
      const fresh = await callApi<StoreSettingsView>('GET', STORE_SETTINGS_PATH);
      if (fresh.ok) {
        setSaved(fresh.body.handledAllergens ?? []);
        setVersion(fresh.body.version);
      }
    }
    const seconds = reply.failure.details?.retryAfterSeconds;
    if (seconds !== undefined) setRetry(seconds);
    setProblem(next);
    return 'failed';
  }

  function discard() {
    setChosen(saved);
    setProblem(null);
  }

  const savedLine =
    saved.length === 0
      ? t('handled-allergens.none-line')
      : t('handled-allergens.current', { list: saved.map(nameOf).join(', ') });

  const banner: ReactNode =
    problem === null ? null : (
      <Banner key="handled-allergens" tone={problem === 'stale' ? 'attention' : 'critical'}>
        {problem === 'stale'
          ? t('error.handled-allergens.conflict', { current: savedLine })
          : problem === 'invalid'
            ? t('error.handled-allergens.invalid')
            : t(`error.${problem}`, { seconds: retry })}
      </Banner>
    );

  return {
    enabled,
    dirty,
    saving,
    save,
    discard,
    banner,
    section: (canEdit: boolean) =>
      !enabled ? null : (
        <SettingsSection title={t('handled-allergens.title')}>
          <SettingRow
            id={ROW_ID}
            label={t('handled-allergens.label')}
            optionalLabel={t('optional')}
            help={t('handled-allergens.help')}
            changed={dirty}
            disabled={!canEdit}
            group
          >
            <div className="grid grid-cols-2 gap-x-6">
              {(allergens ?? []).map((item) => (
                <CheckboxRow
                  key={item.code}
                  name={`handled-allergen.${item.code}`}
                  label={item.name}
                  touch
                  disabled={!canEdit}
                  checked={chosen.includes(item.code)}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked
                        ? [...chosen, item.code]
                        : chosen.filter((code) => code !== item.code),
                    )
                  }
                />
              ))}
            </div>
            <p className="mt-2 text-sm text-fg-muted" role="status">
              {savedLine}
            </p>
          </SettingRow>
        </SettingsSection>
      ),
  };
}
