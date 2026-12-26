'use client';

import {
  Banner,
  Button,
  LoadError,
  SaveBar,
  SettingSwitch,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  SettingsViewOnlyBanner,
  SettingsSkeleton,
  toast,
  useLiveErrors,
  useDelayedLoading,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { SellerPicker, shortId, useSellerNames } from '../customers/seller-names.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { formatMinor } from '../wallet/money.ts';
import { isStepUpCancelled, useGuardedCall, type ProofSubject } from '../step-up/step-up.tsx';
import { DiscountStatus } from './discount-status.tsx';
import { promotionsProblemOf } from './errors.ts';
import {
  checkFirstOrder,
  firstOrderChanges,
  firstOrderDraftOf,
  type FirstOrderDraft,
  type FirstOrderField,
} from './form.ts';
import { FREE_DELIVERY_ROW, FreeDeliveryCard } from './free-delivery-card.tsx';
import {
  freeDeliveryChanges,
  freeDeliveryDraftOf,
  type FreeDeliveryDraft,
} from './free-delivery-form.ts';
import { AreaAdder, OwnAmountsDrawer } from './own-amounts-drawer.tsx';
import {
  FIRST_ORDER_PATH,
  FREE_DELIVERY_PATH,
  SWITCH_PATH,
  freeDeliveryProof,
  type DiscountKind,
  type FirstOrderView,
  type FreeDeliveryArea,
  type FreeDeliveryView,
  type MarketSwitch,
} from './types.ts';

const P = 'promotionsSettings';
const KINDS: readonly DiscountKind[] = ['PERCENT', 'FIXED'];
const ROW: Readonly<Record<FirstOrderField, string>> = {
  percent: 'setting-first-order-percent',
  amount: 'setting-first-order-amount',
  cap: 'setting-first-order-cap',
  minSpend: 'setting-first-order-min-spend',
  budget: 'setting-first-order-budget',
};

type Loaded =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | {
      readonly state: 'ready';
      readonly firstOrder: FirstOrderView;
      readonly freeDelivery: FreeDeliveryView;
    };

/** An area by its name in the panel's language, with its state; its code when it has no name. */
function areaName(area: FreeDeliveryArea, locale: string): string {
  const language = locale.split('-')[0] ?? locale;
  const name =
    area.names[locale] ?? area.names[language] ?? Object.values(area.names)[0] ?? area.code;
  return area.region === null ? name : `${name} (${area.region})`;
}

/**
 * Settings → Promotions: the Market switch, the first-order discount and free delivery, on one page
 * with one save bar. The switch comes with the page; the other two are read here, because the API
 * answers `promotions.disabled` for them while the Market is off. A save writes what changed, one
 * request for each card; the response drives the screen.
 */
export function PromotionsSettingsPanel({
  initial,
  canManageSwitch,
  canManagePromotions,
  canFindSellers = false,
  csrfToken,
}: {
  readonly initial: MarketSwitch;
  readonly canManageSwitch: boolean;
  /** Holds `promotions.promotion.manage`: the first-order and free-delivery cards are there. */
  readonly canManagePromotions: boolean;
  /** Holds `sellers.seller.view`: store names are shown and a seller can be added by name. */
  readonly canFindSellers?: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const instant = useInstant();
  const chrome = useSettingsChrome();
  const guarded = useGuardedCall();
  const [saved, setSaved] = useState<MarketSwitch>(initial);
  const [wantOn, setWantOn] = useState(initial.status === 'active');
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [first, setFirst] = useState<FirstOrderDraft | null>(null);
  const [delivery, setDelivery] = useState<FreeDeliveryDraft | null>(null);
  const [managing, setManaging] = useState<'areas' | 'sellers' | null>(null);
  const sellerNames = useSellerNames();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const refocus = useRef(false);

  const active = saved.status === 'active';
  const showCards = canManagePromotions && active;

  // Each read gets a number; an answer to an older read (one abandoned at the 30 s stall, or
  // replaced by Try again) is dropped, so it never overwrites what the newer read showed.
  const attempt = useRef(0);
  const load = useCallback(async () => {
    const mine = ++attempt.current;
    setLoaded({ state: 'loading' });
    const [order, shipping] = await Promise.all([
      callApi<FirstOrderView>('GET', FIRST_ORDER_PATH),
      callApi<FreeDeliveryView>('GET', FREE_DELIVERY_PATH),
    ]);
    if (mine !== attempt.current) return;
    if (order.ok && shipping.ok) {
      setLoaded({ state: 'ready', firstOrder: order.body, freeDelivery: shipping.body });
      setFirst(firstOrderDraftOf(order.body.settings, order.body.currency));
      setDelivery(freeDeliveryDraftOf(shipping.body));
      return;
    }
    for (const result of [order, shipping]) {
      if (!result.ok && result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
    }
    setLoaded({ state: 'failed' });
  }, []);

  useEffect(() => {
    if (showCards) void load();
  }, [showCards, load]);

  // The sellers with a number of their own are saved by id: their store names are read once.
  const savedSellerIds =
    loaded.state === 'ready' ? loaded.freeDelivery.sellers.map((s) => s.sellerId) : [];
  const savedSellersKey = savedSellerIds.join(',');
  const { resolve } = sellerNames;
  useEffect(() => {
    if (!canFindSellers || savedSellersKey === '') return;
    void resolve(savedSellersKey.split(','), csrfToken);
  }, [canFindSellers, savedSellersKey, resolve, csrfToken]);

  // Shown after 200 ms, held at least 400 ms; at 30 s the load counts as failed.
  const cardsLoading = useDelayedLoading(showCards && loaded.state === 'loading');
  useEffect(() => {
    if (!cardsLoading.stalled) return;
    attempt.current += 1;
    setLoaded({ state: 'failed' });
  }, [cardsLoading.stalled]);

  const ready = loaded.state === 'ready' ? loaded : null;
  // No money is shown or parsed before the Market's own currency is read (never assume AUD).
  const currency = ready?.firstOrder.currency ?? '';
  const money = (minor: string) => formatMinor(minor, currency, locale);

  const check = first === null ? null : checkFirstOrder(first, currency);
  const firstChanged =
    ready === null || first === null
      ? []
      : firstOrderChanges(ready.firstOrder.settings, first, currency);
  const freeDelivery =
    ready === null || delivery === null ? null : freeDeliveryChanges(ready.freeDelivery, delivery);
  // An amount typed wrongly counts as one unsaved change that fails.
  const changeCount =
    (wantOn !== active ? 1 : 0) + firstChanged.length + (freeDelivery?.count ?? 0);
  const failing: readonly FirstOrderField[] =
    firstChanged.length > 0 && check !== null && !check.ok ? check.invalid : [];
  const live = useLiveErrors<FirstOrderField>(failing);
  const shownErrors = live.shown;
  const invalidAmounts = freeDelivery?.invalid ?? [];
  const errorCount = shownErrors.length + invalidAmounts.length;
  const readOnlySwitch = !canManageSwitch;

  const patchFirst = (patch: Partial<FirstOrderDraft>) =>
    setFirst((current) => (current === null ? current : { ...current, ...patch }));
  const patchDelivery = (patch: Partial<FreeDeliveryDraft>) =>
    setDelivery((current) => (current === null ? current : { ...current, ...patch }));
  const sellerName = (sellerId: string) =>
    sellerNames.names.get(sellerId) ??
    t(`${P}.free-delivery.sellers.unknown`, { id: shortId(sellerId) });

  function discard() {
    setWantOn(active);
    if (ready !== null) {
      setFirst(firstOrderDraftOf(ready.firstOrder.settings, currency));
      setDelivery(freeDeliveryDraftOf(ready.freeDelivery));
    }
    setProblem(null);
    live.reset();
  }

  /** After somebody else's change: the settings as they are now, without this page's draft. */
  function reload() {
    setProblem(null);
    live.reset();
    // The button is gone after it: the focus goes to the card with the settings as they are now.
    refocus.current = true;
    void load();
  }

  async function submit() {
    if (busy.current || changeCount === 0) return;
    setProblem(null);
    if (invalidAmounts.length > 0 || (firstChanged.length > 0 && check !== null && !check.ok)) {
      live.attempt();
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      await save();
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  /** One request each; the first refusal stops the rest and what was saved stays saved. */
  async function save() {
    type Step<T> = {
      path: string;
      body: unknown;
      apply: (body: T) => void;
      proofFor?: ProofSubject;
    };
    const steps: Step<never>[] = [];
    if (ready !== null && first !== null && firstChanged.length > 0 && check?.ok === true) {
      steps.push({
        path: FIRST_ORDER_PATH,
        body: check.body,
        apply: (body: FirstOrderView) => {
          setLoaded((current) =>
            current.state === 'ready' ? { ...current, firstOrder: body } : current,
          );
          setFirst(firstOrderDraftOf(body.settings, body.currency));
        },
      });
    }
    if (ready !== null && freeDelivery !== null && freeDelivery.body !== null) {
      steps.push({
        path: FREE_DELIVERY_PATH,
        body: freeDelivery.body,
        // A code is given for the settings as the admin saw them, not for a later version.
        proofFor: freeDeliveryProof(ready.freeDelivery.version),
        apply: (body: FreeDeliveryView) => {
          setLoaded((current) =>
            current.state === 'ready' ? { ...current, freeDelivery: body } : current,
          );
          setDelivery(freeDeliveryDraftOf(body));
        },
      });
    }
    // The switch last, so turning promotions off never leaves a card unsaved behind it.
    if (wantOn !== active) {
      steps.push({
        path: SWITCH_PATH,
        body: { status: wantOn ? 'active' : 'off' },
        apply: (body: MarketSwitch) => setSaved(body),
      });
    }
    for (const step of steps) {
      const result = await guarded<never>('PUT', step.path, step.body, csrfToken, step.proofFor);
      if (!result.ok) {
        if (isStepUpCancelled(result)) return;
        if (result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        const key = promotionsProblemOf(result.failure);
        if (key === 'disabled') {
          setSaved({ status: 'off', updatedAt: saved.updatedAt });
          setWantOn(false);
        }
        setProblem(key);
        return;
      }
      step.apply(result.body);
    }
    live.reset();
    toast.success(t(`${P}.notice.saved`));
  }

  const summaryLabel = (field: FirstOrderField) => t(`${P}.first-order.field.${field}`);
  const errorOf = (field: FirstOrderField) =>
    shownErrors.includes(field) ? t(`${P}.first-order.invalid.${field}`) : undefined;

  const banners = [
    canManageSwitch && canManagePromotions ? null : (
      <SettingsViewOnlyBanner key="view-only" title={t('settings.view-only.title')}>
        {canManageSwitch ? t(`${P}.view-only-cards`) : t('settings.view-only.body')}
      </SettingsViewOnlyBanner>
    ),
    errorCount === 0 ? null : (
      <SettingsErrorSummary
        key="invalid"
        title={t('settings.errors.title', { count: errorCount })}
        items={[
          ...shownErrors.map((field) => ({
            id: ROW[field],
            label: summaryLabel(field),
            reason: errorOf(field),
          })),
          ...invalidAmounts.map((field) => ({
            id: FREE_DELIVERY_ROW[field],
            label: t(`${P}.free-delivery.field.${field}`),
            reason: t(`${P}.free-delivery.invalid`),
          })),
        ]}
        focusSignal={live.attempts}
      />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        <div className="flex flex-col items-start gap-2">
          {t(`${P}.error.${problem}`)}
          {problem === 'changed' ? (
            <Button type="button" variant="secondary" size="sm" onClick={reload}>
              {t(`${P}.reload`)}
            </Button>
          ) : null}
        </div>
      </Banner>
    ),
  ].filter((node) => node !== null);

  const switchChanged = wantOn !== active;
  const canSave = canManageSwitch || canManagePromotions;
  // The save bar waits for the cards' values: none while their skeleton shows.
  const cardsPending = showCards && (loaded.state === 'loading' || cardsLoading.visible);
  const lastChanged =
    saved.updatedAt === null
      ? undefined
      : {
          text: t(`${P}.last-changed`, { when: instant(saved.updatedAt) }),
          dateTime: saved.updatedAt,
        };

  const areaNames = new Map(
    (ready?.freeDelivery.areas ?? []).map((area) => [area.code, areaName(area, locale)]),
  );
  // Outside the page's own form: the drawer is a form too.
  const drawer =
    ready === null || delivery === null || managing === null ? null : managing === 'areas' ? (
      <OwnAmountsDrawer
        kind="areas"
        rows={delivery.areas}
        defaultMinor={freeDelivery?.body?.defaultMinor ?? ready.freeDelivery.defaultMinor}
        currency={currency}
        money={money}
        nameOf={(code) => areaNames.get(code) ?? code}
        isUnknown={(code) => !areaNames.has(code)}
        adder={(listed, add) => (
          <AreaAdder
            options={[...areaNames]
              .filter(([code]) => !listed.has(code))
              .map(([value, label]) => ({ value, label }))
              .sort((a, b) => a.label.localeCompare(b.label, locale))}
            onAdd={add}
          />
        )}
        onDone={(areas) => {
          patchDelivery({ areas });
          setManaging(null);
        }}
        onClose={() => setManaging(null)}
      />
    ) : (
      <OwnAmountsDrawer
        kind="sellers"
        rows={delivery.sellers}
        defaultMinor={
          freeDelivery?.body?.sellerDefaultMinor ?? ready.freeDelivery.sellerDefaultMinor
        }
        currency={currency}
        money={money}
        nameOf={sellerName}
        isUnknown={() => false}
        adder={(_listed, add) =>
          canFindSellers ? (
            <SellerPicker
              label={t(`${P}.free-delivery.drawer.add-seller`)}
              value=""
              name={null}
              csrfToken={csrfToken}
              onChange={(sellerId, name) => {
                if (name !== null) sellerNames.remember(sellerId, name);
                add(sellerId);
              }}
            />
          ) : (
            <p className="m-0 text-sm text-fg-muted">
              {t(`${P}.free-delivery.drawer.no-seller-view`)}
            </p>
          )
        }
        onDone={(sellers) => {
          patchDelivery({ sellers });
          setManaging(null);
        }}
        onClose={() => setManaging(null)}
      />
    );

  return (
    <>
      <SettingsPage
        title={t(`${P}.title`)}
        lastChanged={lastChanged}
        banner={
          banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
        }
        onSubmit={canSave ? () => void submit() : undefined}
        dirty={canSave && changeCount > 0}
        dirtyCount={changeCount}
        leave={chrome.leave}
        saveBar={
          canSave && !cardsPending ? (
            <SaveBar
              {...chrome.saveBar({
                count: changeCount,
                errorCount,
                saving,
                onDiscard: discard,
              })}
            />
          ) : null
        }
      >
        <SettingsSection title={t(`${P}.switch.title`)} description={t(`${P}.switch.intro`)}>
          <SettingRow
            id="setting-promotions-switch"
            settingId="promotions-switch"
            label={t(`${P}.switch.label`)}
            help={t(`${P}.switch.help`)}
            changed={switchChanged}
            disabled={readOnlySwitch}
          >
            <SettingSwitch
              name="promotions-on"
              onText={t(`${P}.state.on`)}
              offText={t(`${P}.state.off`)}
              checked={wantOn}
              onCheckedChange={setWantOn}
            />
          </SettingRow>
        </SettingsSection>

        {!canManagePromotions ? null : !active ? (
          <SettingsSection title={t(`${P}.off.title`)}>
            <div className="px-5 py-4">
              <Banner tone="info">{t(`${P}.off.body`)}</Banner>
            </div>
          </SettingsSection>
        ) : loaded.state === 'loading' || cardsLoading.visible ? (
          <SettingsSkeleton
            label={t(`${P}.loading`)}
            header={false}
            sections={[
              { fields: 4, description: true },
              { fields: 4, description: true },
            ]}
            visible={cardsLoading.visible}
            slow={cardsLoading.slow}
            slowLabel={t('route.slow')}
          />
        ) : loaded.state === 'failed' || first === null || delivery === null ? (
          <LoadError
            className="flex flex-col items-start gap-3"
            message={t(`${P}.load-failed`)}
            retryLabel={t('load.retry')}
            onRetry={() => void load()}
          />
        ) : (
          <>
            <SettingsSection
              title={t(`${P}.first-order.title`)}
              description={t(`${P}.first-order.intro`)}
            >
              <DiscountStatus
                messages={`${P}.first-order.status`}
                enabled={loaded.firstOrder.settings?.enabled ?? false}
                waitingFor={loaded.firstOrder.waitingFor}
                unsaved={firstChanged.includes('enabled')}
              />
              <SettingRow
                settingId="first-order-enabled"
                label={t(`${P}.first-order.field.enabled`)}
                changed={firstChanged.includes('enabled')}
              >
                <SettingSwitch
                  name="first-order-enabled"
                  onText={t(`${P}.state.on`)}
                  offText={t(`${P}.state.off`)}
                  checked={first.enabled}
                  onCheckedChange={(checked) => patchFirst({ enabled: checked })}
                />
              </SettingRow>
              <SettingRow
                label={t(`${P}.first-order.field.kind`)}
                changed={firstChanged.includes('kind')}
              >
                <SettingSelect
                  name="first-order-kind"
                  options={KINDS.map((kind) => ({
                    value: kind,
                    label: t(`${P}.first-order.kind.${kind}`),
                  }))}
                  value={first.kind}
                  onChange={(event) => patchFirst({ kind: event.target.value as DiscountKind })}
                />
              </SettingRow>
              {first.kind === 'PERCENT' ? (
                <>
                  <SettingRow
                    id={ROW.percent}
                    label={t(`${P}.first-order.field.percent`)}
                    help={t(`${P}.first-order.help.percent`)}
                    changed={firstChanged.includes('percent')}
                    error={errorOf('percent')}
                  >
                    <SettingInput
                      name="first-order-percent"
                      inputMode="decimal"
                      autoComplete="off"
                      className="md:max-w-40"
                      value={first.percent}
                      onChange={(event) => patchFirst({ percent: event.target.value })}
                      onBlur={() => live.touch('percent')}
                    />
                  </SettingRow>
                  <SettingRow
                    id={ROW.cap}
                    label={t(`${P}.first-order.field.cap`)}
                    optionalLabel={t(`${P}.optional`)}
                    help={t(`${P}.first-order.help.cap`)}
                    changed={firstChanged.includes('cap')}
                    error={errorOf('cap')}
                  >
                    <SettingInput
                      name="first-order-cap"
                      inputMode="decimal"
                      autoComplete="off"
                      className="md:max-w-40"
                      prefix={currency}
                      value={first.cap}
                      onChange={(event) => patchFirst({ cap: event.target.value })}
                      onBlur={() => live.touch('cap')}
                    />
                  </SettingRow>
                </>
              ) : (
                <SettingRow
                  id={ROW.amount}
                  label={t(`${P}.first-order.field.amount`)}
                  changed={firstChanged.includes('amount')}
                  error={errorOf('amount')}
                >
                  <SettingInput
                    name="first-order-amount"
                    inputMode="decimal"
                    autoComplete="off"
                    className="md:max-w-40"
                    prefix={currency}
                    value={first.amount}
                    onChange={(event) => patchFirst({ amount: event.target.value })}
                    onBlur={() => live.touch('amount')}
                  />
                </SettingRow>
              )}
              <SettingRow
                id={ROW.minSpend}
                label={t(`${P}.first-order.field.minSpend`)}
                help={t(`${P}.first-order.help.minSpend`)}
                changed={firstChanged.includes('minSpend')}
                error={errorOf('minSpend')}
              >
                <SettingInput
                  name="first-order-min-spend"
                  inputMode="decimal"
                  autoComplete="off"
                  className="md:max-w-40"
                  prefix={currency}
                  value={first.minSpend}
                  onChange={(event) => patchFirst({ minSpend: event.target.value })}
                  onBlur={() => live.touch('minSpend')}
                />
              </SettingRow>
              <SettingRow
                id={ROW.budget}
                label={t(`${P}.first-order.field.budget`)}
                help={t(`${P}.first-order.help.budget`)}
                changed={firstChanged.includes('budget')}
                error={errorOf('budget')}
              >
                <SettingInput
                  name="first-order-budget"
                  inputMode="decimal"
                  autoComplete="off"
                  className="md:max-w-40"
                  prefix={currency}
                  value={first.budget}
                  onChange={(event) => patchFirst({ budget: event.target.value })}
                  onBlur={() => live.touch('budget')}
                />
              </SettingRow>
            </SettingsSection>

            <div
              ref={(node) => {
                if (node === null || !refocus.current) return;
                refocus.current = false;
                node.focus();
              }}
              role="group"
              aria-label={t(`${P}.free-delivery.title`)}
              tabIndex={-1}
              className="rounded-lg outline-none focus-visible:outline-2 focus-visible:outline-focus"
            >
              <FreeDeliveryCard
                saved={loaded.freeDelivery}
                draft={delivery}
                changed={freeDelivery?.changed ?? []}
                invalid={invalidAmounts}
                money={money}
                onChange={patchDelivery}
                onManage={setManaging}
              />
            </div>
          </>
        )}
      </SettingsPage>
      {drawer}
    </>
  );
}
