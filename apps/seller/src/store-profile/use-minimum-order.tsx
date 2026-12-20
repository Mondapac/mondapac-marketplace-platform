'use client';

import { Banner, Button, SettingInput, SettingRow, SettingsSection, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode, type RefObject } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  MINIMUM_ORDER_PATH,
  STORE_SETTINGS_PATH,
  exampleText,
  fieldText,
  moneyText,
  parseAmount,
  type StoreSettingsView,
} from './minimum-order.ts';

type Problem =
  'amount' | 'currency' | 'stale' | 'throttled' | 'denied' | 'csrf' | 'unavailable' | 'unknown';

const ROW_ID = 'setting-minimum-order';

function problemOf(code: string, status: number): Problem {
  switch (code) {
    case 'minimum-order.amount':
      return 'amount';
    case 'minimum-order.currency':
      return 'currency';
    case 'conflict.stale':
      return 'stale';
    case 'request.throttled':
      return 'throttled';
    case 'access.denied':
      return 'denied';
    case 'request.csrf':
      return 'csrf';
    default:
      return status === 503 || status === 0 ? 'unavailable' : 'unknown';
  }
}

/**
 * The minimum order of the Store profile page (sellers UX 3.1a): one optional amount in the
 * Market's currency. It is its own resource, so it saves through its own call (a two-step code is
 * asked when the shop's rules guard store terms) while the page keeps its one save bar.
 */
export function useMinimumOrder({
  initial,
  csrfToken,
  version,
}: {
  /** Null: the member may not read the settings, so there is no card and nothing to save. */
  readonly initial: StoreSettingsView | null;
  readonly csrfToken: string;
  /** The store settings version shared with the other store settings cards of the page. */
  readonly version?: RefObject<number>;
}) {
  const t = useTranslations('store-settings');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const enabled = initial !== null;
  const start: StoreSettingsView = initial ?? {
    version: 0,
    minimumOrder: null,
    currency: 'XXX',
    maximumAmount: 0,
  };
  const { currency, maximumAmount } = start;
  const [saved, setSaved] = useState(start);
  const textOf = (view: StoreSettingsView) =>
    view.minimumOrder === null ? '' : fieldText(view.minimumOrder.amount, locale, currency);
  const [text, setText] = useState(textOf(start));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [retry, setRetry] = useState(60);
  const [saving, setSaving] = useState(false);

  const parsed = parseAmount(text, locale, currency, maximumAmount);
  const savedAmount = saved.minimumOrder?.amount ?? null;
  const dirty =
    enabled && parsed === 'invalid'
      ? text !== textOf(saved)
      : (parsed === 'empty' ? null : parsed) !== savedAmount;
  const example = exampleText(locale, currency);
  const none = t('minimum-order.none');
  const latest = (view: StoreSettingsView) =>
    view.minimumOrder === null ? none : moneyText(view.minimumOrder.amount, locale, currency);

  async function save(): Promise<'saved' | 'failed' | 'stopped'> {
    if (parsed === 'invalid') {
      setProblem('amount');
      document.getElementById(ROW_ID)?.querySelector('input')?.focus();
      return 'failed';
    }
    setProblem(null);
    setSaving(true);
    const body = {
      expectedVersion: version?.current ?? saved.version,
      minimumOrder: parsed === 'empty' ? null : { amount: parsed, currency },
    };
    const reply = await guarded<StoreSettingsView>('PUT', MINIMUM_ORDER_PATH, body, csrfToken);
    setSaving(false);
    if (reply.ok) {
      if (version !== undefined) version.current = reply.body.version;
      setSaved(reply.body);
      setText(textOf(reply.body));
      toast.success(
        reply.body.minimumOrder === null ? t('minimum-order.toast.removed') : t('saved'),
      );
      return 'saved';
    }
    if (isStepUpCancelled(reply)) return 'stopped';
    if (reply.failure.status === 401) {
      window.location.assign('/session-ended');
      return 'stopped';
    }
    const next = problemOf(reply.failure.code, reply.failure.status);
    if (next === 'stale') {
      // Show what is saved now; the typed text stays.
      const fresh = await callApi<StoreSettingsView>('GET', STORE_SETTINGS_PATH);
      if (fresh.ok) {
        setSaved(fresh.body);
        if (version !== undefined) version.current = fresh.body.version;
      }
    }
    const seconds = reply.failure.details?.retryAfterSeconds;
    if (seconds !== undefined) setRetry(seconds);
    setProblem(next);
    return 'failed';
  }

  function discard() {
    setText(textOf(saved));
    setProblem(null);
  }

  const banner: ReactNode =
    problem === null || problem === 'amount' ? null : (
      <Banner
        key="minimum-order"
        tone={problem === 'stale' || problem === 'currency' ? 'attention' : 'critical'}
      >
        {problem === 'currency' ? (
          <span className="flex flex-wrap items-center gap-3">
            {t('error.minimum-order.currency', { currencyCode: currency })}
            <Button variant="link" onClick={() => window.location.reload()}>
              {t('reload')}
            </Button>
          </span>
        ) : problem === 'stale' ? (
          t('error.minimum-order.conflict', { amountOrNone: latest(saved) })
        ) : (
          t(`error.${problem}`, { seconds: retry })
        )}
      </Banner>
    );

  return {
    enabled,
    dirty,
    /** The amount was refused and is shown as an error (it counts in the save bar). */
    invalid: problem === 'amount',
    saving,
    save,
    discard,
    banner,
    section: (canEdit: boolean) =>
      !enabled ? null : (
        <SettingsSection title={t('title')}>
          <SettingRow
            id={ROW_ID}
            label={t('minimum-order.label')}
            optionalLabel={t('optional')}
            help={
              <>
                {t('minimum-order.help.unit', { currencyCode: currency })}
                <br />
                {t('minimum-order.help.applies')}
              </>
            }
            changed={dirty}
            disabled={!canEdit}
            error={problem === 'amount' ? t('error.minimum-order.amount', { example }) : undefined}
          >
            <SettingInput
              type="text"
              inputMode="decimal"
              autoComplete="off"
              dir="ltr"
              prefix={currency}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                if (problem === 'amount') setProblem(null);
              }}
            />
            <p className="mt-2 text-sm text-fg-muted" role="status">
              {saved.minimumOrder === null
                ? t('minimum-order.none-line')
                : t('minimum-order.current', { amount: latest(saved) })}
            </p>
            {canEdit && saved.minimumOrder !== null ? (
              <Button
                variant="link"
                aria-label={t('minimum-order.remove-label')}
                onClick={() => {
                  setText('');
                  setProblem(null);
                }}
              >
                {t('minimum-order.remove')}
              </Button>
            ) : null}
          </SettingRow>
        </SettingsSection>
      ),
  };
}
