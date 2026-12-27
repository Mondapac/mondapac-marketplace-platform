'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  DataList,
  FormActionBar,
  LinkButton,
  PageHeader,
  SearchSelect,
  SegmentedControl,
  Select,
  SwitchRow,
  TextField,
  WeeklyHoursFields,
  toast,
  weeklyHoursText,
  type WeeklyHoursProblem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { useSelectLabels } from '../../attributes/select-labels.ts';
import { formatDay } from '../../catalog/product-form/certificate-types.ts';
import { localToInstant } from '../../content/slides/zone-time.ts';
import type { CustomerGroup, CustomerGroupsAnswer } from '../../customers/groups-types.ts';
import { useWeeklyHoursCopy, useWeeklyHoursWords } from '../hours-words.ts';
import { bpsOf } from '../../promotions-settings/form.ts';
import { formatInstantInZone } from '../../shared/format.ts';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { useEditorLeave } from '../../shared/form-save-bar.tsx';
import { numberFormat } from '../../shared/intl.ts';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import { ServiceAreaPickerField } from '../../shared/picker/service-area-picker-field.tsx';
import { StorePickerField } from '../../shared/picker/store-picker-field.tsx';
import { isStepUpCancelled, useGuardedCall } from '../../step-up/step-up.tsx';
import { MoneyField } from '../../wallet/money-field.tsx';
import { exampleAmount, formatMinor } from '../../wallet/money.ts';
import { problemOf, type PromotionProblem } from '../promotion-commands.ts';
import { useRuleNames } from '../rule-names.ts';
import { ruleRows, ruleSentences, type RuleWords } from '../promotion-rule.ts';
import {
  GOODS_FIELDS,
  PROMOTIONS_HREF,
  editPromotionHref,
  promotionHref,
  promotionPath,
  type GoodsKind,
  type PromotionDetail,
} from '../types.ts';
import {
  isTestOnly,
  MAX_SELLERS,
  MAX_TIERS,
  MAX_ZONES,
  PROMOTIONS_WRITE_PATH,
  SEGMENTS,
  hasGroup,
  hasHours,
  hasTiers,
  hasZones,
  isCode,
  isGift,
  isLargeCode,
  needsFreshCode,
  previewDetail,
  problemsFromApi,
  problemsOf,
  requestOf,
  zoneOf,
  type FormField,
  type FormOptions,
  type FormProblems,
  type PromotionForm,
  type Segment,
} from './promotion-form.ts';
import { GoodsField, type GoodsGates } from './goods-field.tsx';
import { TryCart } from './try-cart.tsx';

/** Which pickers the admin's own keys can read; without one the picks stay as they are. */
export interface PromotionFormGates extends GoodsGates {
  readonly sellers: boolean;
  readonly customers: boolean;
}

type GoodsIds = (typeof GOODS_FIELDS)[GoodsKind];
type SaveProblem = PromotionProblem | 'fields' | 'fixed' | 'code-taken';

/**
 * Create, edit and duplicate a platform promotion on one page (marketing plan PR 0.4): cards for
 * what it does, who may use it, its limits, who pays and its dates; beside them the promotion in
 * plain words and a cart to try it on before anything is saved. The type, the code and who pays
 * are fixed once it is created.
 */
export function PromotionFormPage({
  initial,
  saved,
  options,
  gates,
  csrfToken,
}: {
  readonly initial: PromotionForm;
  /** The promotion that is edited; null for a new one (and for a copy). */
  readonly saved: PromotionDetail | null;
  readonly options: FormOptions;
  readonly gates: PromotionFormGates;
  readonly csrfToken: string;
}) {
  const t = useTranslations('promotions');
  const tf = useTranslations('promotions.form');
  const tr = useTranslations('promotions.rule');
  const locale = useLocale();
  const router = useRouter();
  const guarded = useGuardedCall();
  const [form, setForm] = useState(initial);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [attempts, setAttempts] = useState(0);
  // What the API found, kept until its field is edited.
  const [refused, setRefused] = useState<FormProblems>({});
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const inFlight = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const removal = useConfirmRemove();

  const { type, kind } = form;
  const { currency } = options;
  const zone = zoneOf(options, saved);
  const editing = saved !== null;
  const gift = isGift(type);
  const spent = saved?.usage.spentMinor ?? '0';
  const problems = problemsOf(form, options, zone, spent);
  const dirty = !done && JSON.stringify(form) !== JSON.stringify(initial);
  const leave = useEditorLeave(dirty, form.name.trim() || tf('unnamed'));
  const back = editing ? promotionHref(saved.id) : PROMOTIONS_HREF;
  const title = editing ? tf('title-edit') : tf('title-new', { type: t(`type.${type}`) });

  // After a Save that failed, the first wrong field takes the focus.
  useEffect(() => {
    if (attempts === 0) return;
    body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);

  const money = (minor: string) => formatMinor(minor, currency, locale);
  const percent = (bps: number) =>
    numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);

  function change(patch: Partial<PromotionForm>, ...fields: FormField[]) {
    setForm((current) => ({ ...current, ...patch }));
    setProblem((current) => (current === 'fields' || current === 'code-taken' ? null : current));
    setRefused((current) => {
      const rest = { ...current };
      for (const field of fields) delete rest[field];
      return rest;
    });
  }
  const touch = (field: FormField) => () =>
    setTouched((current) => (current.has(field) ? current : new Set(current).add(field)));
  const errorOf = (field: FormField): string | undefined => {
    const found =
      refused[field] ?? (attempts > 0 || touched.has(field) ? problems[field] : undefined);
    return found === undefined
      ? undefined
      : tf(`error.${found}`, {
          example: exampleAmount(currency),
          spent: money(spent),
          max: percent(options.sellerMaxDiscountBps),
        });
  };
  /** The wiring of a text field: its value, its error, and when it may start to complain. */
  const text = (
    field: Exclude<
      FormField,
      | 'tiers'
      | `tiers.${string}`
      | 'goods'
      | GoodsIds
      | 'sellerIds'
      | 'giftProductId'
      | 'zones'
      | 'combinable'
      | 'testMode'
      | 'hours'
    >,
  ) => ({
    value: String(form[field]),
    error: errorOf(field),
    onBlur: touch(field),
    onChange: (event: { target: { value: string } }) =>
      change({ [field]: event.target.value }, field),
  });
  // Shown after a Save that failed: while the fields are being filled in, half of it is no mistake.
  const hoursProblem = (refused.hours ??
    (attempts > 0 ? problems.hours : undefined) ??
    null) as WeeklyHoursProblem | null;
  const optional = { optionalLabel: tf('optional') };

  const showProblems = (found: FormProblems) => {
    setRefused((current) => ({ ...current, ...found }));
    setAttempts((count) => count + 1);
  };

  async function save() {
    if (inFlight.current) return;
    setProblem(null);
    if (Object.keys(problems).length > 0) {
      setProblem('fields');
      setAttempts((count) => count + 1);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    const request = requestOf(form, options, saved);
    const result = editing
      ? await guarded<PromotionDetail>(
          'PATCH',
          promotionPath(saved.id),
          { ...request, expectedUpdatedAt: saved.updatedAt },
          csrfToken,
        )
      : await guarded<PromotionDetail>('POST', PROMOTIONS_WRITE_PATH, request, csrfToken);
    inFlight.current = false;
    setSaving(false);
    if (result.ok) {
      setDone(true);
      toast.success(tf(editing ? 'saved' : 'created', { name: form.name.trim() }));
      router.push(
        `${promotionHref(result.body.id)}${!editing && type === 'BATCH_CODE' ? '?tab=codes' : ''}`,
      );
      return;
    }
    if (isStepUpCancelled(result)) return;
    const { failure } = result;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (failure.code === 'promotions.code-taken') {
      setProblem('code-taken');
      showProblems({ code: 'code-taken' });
      return;
    }
    // Its test mode or hand-made group: the form shows no message beside those.
    if (failure.details?.fields?.some((field) => field.code === 'immutable') === true) {
      setProblem('fixed');
      return;
    }
    if (failure.code === 'validation.failed') {
      const { problems: found, unplaced } = problemsFromApi(failure.details?.fields ?? [], kind);
      setProblem(unplaced || Object.keys(found).length === 0 ? 'generic' : 'fields');
      showProblems(found);
      return;
    }
    setProblem(problemOf(failure));
  }

  const tier = (index: number, part: 'threshold' | 'value') => ({
    value: form.tiers[index]?.[part] ?? '',
    error: errorOf(`tiers.${index}.${part}`),
    onBlur: touch(`tiers.${index}.${part}`),
    onChange: (event: { target: { value: string } }) =>
      change(
        {
          tiers: form.tiers.map((row, at) =>
            at === index ? { ...row, [part]: event.target.value } : row,
          ),
        },
        `tiers.${index}.${part}`,
        'tiers',
      ),
  });

  const kindControl = (
    <SegmentedControl
      label={tf('kind.label')}
      value={kind}
      options={[
        { value: 'PERCENT', label: t('reward-kind.PERCENT') },
        { value: 'FIXED', label: t('reward-kind.FIXED') },
      ]}
      onChange={(next) =>
        // The steps keep their carts, not their discounts: 10% must not turn into 10 dollars.
        setForm((current) =>
          current.kind === next
            ? current
            : {
                ...current,
                kind: next === 'FIXED' ? 'FIXED' : 'PERCENT',
                tiers: current.tiers.map((row) => ({ ...row, value: '' })),
              },
        )
      }
    />
  );
  const detail = previewDetail(form, options, zone);
  const names = useRuleNames(detail, gates);
  const hoursWords = useWeeklyHoursWords();
  const hoursCopy = useWeeklyHoursCopy();
  const words: RuleWords = {
    names,
    locale,
    t: (key, values) => tr(key, values),
    money,
    percent,
    hours: (hours) => weeklyHoursText(hours, locale, hoursWords),
    day: (date) => formatDay(date, locale),
  };
  const when = (local: string) => {
    const instant = localToInstant(local, zone);
    return instant === null ? null : formatInstantInZone(instant, locale, zone);
  };
  const split = bpsOf(form.split);
  const locked = tf('locked');
  /** Picks that stay as they are because the admin's keys do not open their list. */
  const closed = (field: 'sellers' | 'zones', count: number) => (
    <p className="text-sm text-fg-muted">{tf(`${field}.no-access`, { count })}</p>
  );

  return (
    <div className="flex flex-col gap-4" ref={body}>
      <BackLink href={back} label={tf(editing ? 'back-one' : 'back')} />
      <PageHeader title={title} />
      {isTestOnly(options, type) ? <Banner tone="info">{tf('test-mode-only')}</Banner> : null}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <form
          id="promotion-form"
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Card title={tf('basics')}>
            <TextField
              label={tf('name.label')}
              help={tf(type === 'CO_FUNDED_CAMPAIGN' ? 'name.help-campaign' : 'name.help')}
              maxLength={120}
              autoComplete="off"
              {...text('name')}
            />
            {editing ? <p className="text-sm text-fg-muted">{tf('locked-both')}</p> : null}
            {editing ? (
              <DataList
                missing=""
                rows={[
                  { label: tf('type'), value: t(`type.${type}`) },
                  ...(form.code === ''
                    ? []
                    : [{ label: tf('code.label'), value: <span dir="ltr">{form.code}</span> }]),
                ]}
              />
            ) : type === 'CART_CODE' ? (
              <TextField
                label={tf('code.label')}
                help={tf('code.help')}
                maxLength={32}
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                {...text('code')}
                onChange={(event) => change({ code: event.target.value.toUpperCase() }, 'code')}
              />
            ) : null}
            {!editing && type === 'BATCH_CODE' ? (
              <p className="text-sm text-fg-muted">{tf('batch')}</p>
            ) : null}
          </Card>

          <Card title={tf(gift ? 'gift.title' : 'discount')}>
            {gift ? null : kindControl}
            {gift ? (
              <>
                <p className="text-sm text-fg-muted">{tf('gift.body')}</p>
                {gates.products ? (
                  <ProductPickerField
                    label={tf('gift.product')}
                    help={tf('gift.product-help')}
                    error={errorOf('giftProductId')}
                    ids={form.giftProductId === '' ? [] : [form.giftProductId]}
                    max={1}
                    ordered={false}
                    disabled={saving}
                    onChange={([giftProductId = '']) => change({ giftProductId }, 'giftProductId')}
                  />
                ) : (
                  <>
                    <p className="text-sm text-fg-muted">
                      {tf('goods.no-access.PRODUCT', {
                        count: form.giftProductId === '' ? 0 : 1,
                      })}
                    </p>
                    {errorOf('giftProductId') === undefined ? null : (
                      <p className="text-sm text-critical-fg">{errorOf('giftProductId')}</p>
                    )}
                  </>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    label={tf('gift.units')}
                    help={tf('gift.units-help')}
                    inputMode="numeric"
                    autoComplete="off"
                    {...text('giftUnits')}
                  />
                  <MoneyField
                    label={tf('gift.price', { currency })}
                    help={tf('gift.price-help')}
                    {...text('amount')}
                  />
                </div>
                <Banner tone="attention">{tf('gift.commission')}</Banner>
              </>
            ) : hasTiers(type) ? (
              <div className="flex flex-col gap-4">
                {form.tiers.map((_, index) => (
                  <fieldset key={index} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
                    <legend className="mb-1 p-0 text-sm font-semibold text-fg">
                      {tf('tier.title', { number: index + 1 })}
                    </legend>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <MoneyField
                        label={tf('tier.threshold', { currency })}
                        {...tier(index, 'threshold')}
                      />
                      <MoneyField
                        label={tf(kind === 'PERCENT' ? 'percent' : 'amount', { currency })}
                        {...tier(index, 'value')}
                      />
                    </div>
                    {form.tiers.length === 1 ? null : (
                      <div>
                        <Button
                          variant="link"
                          size="sm"
                          type="button"
                          onClick={() =>
                            removal.ask({
                              what: { name: tf('tier.title', { number: index + 1 }) },
                              effect: 'save',
                              onConfirm: () => {
                                setRefused({});
                                change({ tiers: form.tiers.filter((__, at) => at !== index) });
                              },
                            })
                          }
                        >
                          {tf('tier.remove', { number: index + 1 })}
                        </Button>
                      </div>
                    )}
                  </fieldset>
                ))}
                {errorOf('tiers') === undefined ? null : (
                  <p className="text-sm text-critical-fg">{errorOf('tiers')}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    disabled={form.tiers.length >= MAX_TIERS}
                    onClick={() =>
                      change({ tiers: [...form.tiers, { threshold: '', value: '' }] }, 'tiers')
                    }
                  >
                    {tf('tier.add')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {kind === 'PERCENT' ? (
                  <TextField
                    label={tf('percent')}
                    inputMode="decimal"
                    dir="ltr"
                    autoComplete="off"
                    {...text('percent')}
                  />
                ) : (
                  <MoneyField label={tf('amount', { currency })} {...text('amount')} />
                )}
              </div>
            )}
            {isLargeCode(form, options) ? (
              <Banner tone="attention">
                {tf('large-code', { percent: percent(options.codeWarningBps) })}
              </Banner>
            ) : null}
            {gift ? null : (
              <div className="grid gap-4 sm:grid-cols-2">
                <MoneyField
                  label={tf('max-per-order', { currency })}
                  {...optional}
                  {...text('maxPerOrder')}
                />
                {kind === 'PERCENT' && initial.cap !== '' ? (
                  <MoneyField label={tf('cap', { currency })} {...optional} {...text('cap')} />
                ) : null}
              </div>
            )}
          </Card>

          <Card title={tf('who')}>
            {type === 'CUSTOMER_GROUP' ? (
              <>
                <Select
                  label={tf('segment.label')}
                  value={form.segment}
                  options={SEGMENTS.map((value) => ({
                    value,
                    label: tf(`segment.option.${value}`),
                  }))}
                  onChange={(event) =>
                    change({ segment: event.target.value as Segment }, 'days', 'groupId', 'zones')
                  }
                />
                {form.segment === 'RETURNING_CUSTOMER' ? (
                  <TextField
                    label={tf('segment.days')}
                    help={tf('segment.days-help')}
                    inputMode="numeric"
                    autoComplete="off"
                    {...text('days')}
                  />
                ) : null}
              </>
            ) : null}
            {isCode(type) ? (
              <SwitchRow
                label={tf('group-only.label')}
                help={tf(gates.customers ? 'group-only.help' : 'group.no-access')}
                checked={hasGroup(form)}
                disabled={!gates.customers}
                onCheckedChange={(on) =>
                  change({ segment: on ? 'MANUAL_GROUP' : 'RETURNING_CUSTOMER' }, 'groupId')
                }
              />
            ) : null}
            {hasGroup(form) && (gates.customers || !isCode(type)) ? (
              <GroupField
                value={form.groupId}
                allowed={gates.customers}
                error={errorOf('groupId')}
                onChange={(groupId) => change({ groupId }, 'groupId')}
              />
            ) : null}
            {hasTiers(type) ? null : (
              <div className="grid gap-4 sm:grid-cols-2">
                <MoneyField
                  label={tf('min-spend', { currency })}
                  {...(gift ? { help: tf('gift.min-spend-help') } : {})}
                  {...(type === 'FREE_SHIPPING' || gift ? {} : optional)}
                  {...text('minSpend')}
                />
              </div>
            )}
            <GoodsField
              form={form}
              gates={gates}
              disabled={saving}
              errorOf={errorOf}
              onChange={(patch) => change(patch, ...Object.values(GOODS_FIELDS), 'name', 'code')}
            />
            {gates.sellers ? (
              <StorePickerField
                csrfToken={csrfToken}
                label={tf(gift ? 'gift.store' : 'sellers.label')}
                addLabel={tf(gift ? 'gift.store-add' : 'sellers.add')}
                help={tf(
                  gift
                    ? 'gift.store-help'
                    : type === 'CO_FUNDED_CAMPAIGN'
                      ? 'sellers.help-campaign'
                      : 'sellers.help',
                )}
                error={errorOf('sellerIds')}
                ids={form.sellerIds}
                max={gift ? 1 : MAX_SELLERS}
                ordered={false}
                disabled={saving}
                onChange={(sellerIds) => change({ sellerIds }, 'sellerIds', 'name', 'code')}
              />
            ) : (
              closed('sellers', form.sellerIds.length)
            )}
            {!hasZones(form) ? null : gates.sellers ? (
              <ServiceAreaPickerField
                label={tf('zones.label')}
                help={tf(type === 'CUSTOMER_GROUP' ? 'zones.help-required' : 'zones.help')}
                error={errorOf('zones')}
                ids={form.zones}
                max={MAX_ZONES}
                ordered={false}
                disabled={saving}
                onChange={(zones) => change({ zones }, 'zones')}
              />
            ) : (
              closed('zones', form.zones.length)
            )}
          </Card>

          <Card title={tf('limits')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <MoneyField
                label={tf('budget.label', { currency })}
                help={
                  editing && spent !== '0'
                    ? tf('budget.help-spent', { spent: money(spent) })
                    : tf('budget.help')
                }
                {...text('budget')}
              />
              {type === 'FLASH_SALE' ? (
                <TextField
                  label={tf('unit-limit.label')}
                  help={tf('unit-limit.help')}
                  inputMode="numeric"
                  autoComplete="off"
                  {...text('unitLimit')}
                />
              ) : null}
              <TextField
                label={tf('total-uses')}
                {...(type === 'BATCH_CODE' ? { help: tf('total-uses-help-codes') } : {})}
                inputMode="numeric"
                autoComplete="off"
                {...optional}
                {...text('totalUses')}
              />
              <TextField
                label={tf('uses-per-customer')}
                {...(type === 'BATCH_CODE' ? { help: tf('uses-per-customer-help-codes') } : {})}
                inputMode="numeric"
                autoComplete="off"
                {...optional}
                {...text('usesPerCustomer')}
              />
            </div>
            {needsFreshCode(form, options, saved) ? (
              <Banner tone="info">
                {tf('step-up', { amount: money(options.stepUpAboveMinor) })}
              </Banner>
            ) : null}
            <SwitchRow
              label={tf('combine.label')}
              help={tf('combine.help')}
              checked={form.combinable}
              onCheckedChange={(combinable) => change({ combinable }, 'combinable')}
            />
          </Card>

          <Card title={tf('pays.title')}>
            {type === 'CO_FUNDED_CAMPAIGN' ? (
              <>
                {editing ? (
                  <p>
                    {tr('pays-shared', {
                      platform: percent(split ?? 0),
                      sellers: percent(10_000 - (split ?? 0)),
                    })}
                    {'. '}
                    {locked}
                  </p>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      label={tf('pays.split')}
                      help={
                        split === null || split === 10_000
                          ? tf('pays.split-help')
                          : tf('pays.split-example', {
                              ten: money(share(10_000, currency)),
                              platform: money(share(split, currency)),
                              sellers: money(share(10_000 - split, currency)),
                            })
                      }
                      inputMode="decimal"
                      dir="ltr"
                      autoComplete="off"
                      {...text('split')}
                    />
                  </div>
                )}
                <p className="text-sm text-fg-muted">{tf('pays.campaign')}</p>
                {editing ? <Banner tone="attention">{tf('pays.rejoin')}</Banner> : null}
              </>
            ) : (
              <p>{tf(gift ? 'pays.platform-gift' : 'pays.platform')}</p>
            )}
            {gift ? null : (
              <p className="text-sm text-fg-muted">
                {tf(type === 'FREE_SHIPPING' ? 'pays.limit-delivery' : 'pays.limit')}
              </p>
            )}
            {isTestOnly(options, type) ? null : (
              <SwitchRow
                label={tf('test-mode.label')}
                help={tf('test-mode.help')}
                checked={form.testMode}
                onCheckedChange={(testMode) => change({ testMode }, 'testMode')}
              />
            )}
          </Card>

          <Card title={t('detail.schedule')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                type="datetime-local"
                label={t('detail.starts')}
                help={tf('zone', { zone })}
                {...text('startsAt')}
              />
              <TextField
                type="datetime-local"
                label={t('detail.ends')}
                help={tf(type === 'FLASH_SALE' ? 'ends-required' : 'ends-help')}
                {...(type === 'FLASH_SALE' ? {} : optional)}
                {...text('endsAt')}
              />
            </div>
            {hasHours(type) ? (
              <WeeklyHoursFields
                value={form.hours}
                zone={options.timeZone}
                savedZone={saved?.hours?.timeZone ?? null}
                problem={hoursProblem}
                locale={locale}
                copy={hoursCopy}
                onChange={(hours) => change({ hours }, 'hours')}
              />
            ) : null}
          </Card>
        </form>

        <div className="flex min-w-0 flex-col gap-4">
          <Card title={tf('summary.title')}>
            {detail === null ? (
              <p className="text-fg-muted">{tf(gift ? 'summary.empty-gift' : 'summary.empty')}</p>
            ) : (
              <>
                <div className="flex flex-col gap-1">
                  {ruleSentences(detail, words).map((sentence, index) => (
                    <p key={index} className="font-medium wrap-anywhere">
                      {sentence}
                    </p>
                  ))}
                </div>
                <DataList
                  variant="stacked"
                  missing={t('detail.no-end')}
                  rows={[
                    ...ruleRows(detail, words).map((row) => ({
                      label: tr(`label.${row.key}`),
                      value: <bdi className="wrap-anywhere">{row.value}</bdi>,
                    })),
                    {
                      label: t('detail.budget'),
                      value:
                        detail.budgetMinor === null ? tf('not-set') : money(detail.budgetMinor),
                    },
                    { label: t('detail.starts'), value: when(form.startsAt) ?? tf('not-set') },
                    { label: t('detail.ends'), value: when(form.endsAt) },
                  ]}
                />
              </>
            )}
          </Card>
          <TryCart
            form={form}
            options={options}
            csrfToken={csrfToken}
            onProblems={showProblems}
            request={() => {
              // A name is not needed to try the cart.
              const named = form.name.trim() === '' ? { ...form, name: tf('unnamed') } : form;
              const failing = Object.keys(problemsOf(named, options, zone, spent));
              if (failing.length > 0) {
                setAttempts((count) => count + 1);
                return null;
              }
              return {
                promotion: requestOf(named, options, saved),
                ...(editing ? { promotionId: saved.id } : {}),
              };
            }}
          />
        </div>
      </div>
      {problem === null ? null : (
        <Banner tone="critical">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{tf(`problem.${problem}`)}</span>
            {problem === 'changed' && editing ? (
              <LinkButton variant="secondary" href={editPromotionHref(saved.id)}>
                {t('dialog.reload')}
              </LinkButton>
            ) : null}
          </div>
        </Banner>
      )}
      <FormActionBar status={editing ? tf('new-orders') : null}>
        <Button
          variant="secondary"
          type="button"
          disabled={saving}
          onClick={() => leave.confirm(() => router.push(back))}
        >
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" form="promotion-form" loading={saving}>
          {tf(editing ? 'save' : 'create')}
        </Button>
      </FormActionBar>
      {leave.dialog}
      {removal.dialog}
    </div>
  );
}

/** A share of a discount of ten (10.00, or 10 yen), in minor units, for the example under the campaign's split. */
function share(bps: number, currency: string): string {
  const decimals = exampleAmount(currency).split('.')[1]?.length ?? 0;
  return ((10n * 10n ** BigInt(decimals) * BigInt(bps)) / 10_000n).toString();
}

/** One of the Market’s customer groups, by name. */
function GroupField({
  value,
  allowed,
  error,
  onChange,
}: {
  readonly value: string;
  readonly allowed: boolean;
  readonly error: string | undefined;
  readonly onChange: (groupId: string) => void;
}) {
  const t = useTranslations('promotions.form.group');
  const labels = useSelectLabels();
  const [groups, setGroups] = useState<readonly CustomerGroup[] | 'loading' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    void callApi<CustomerGroupsAnswer>('GET', 'customers/admin/groups').then((result) => {
      if (live) setGroups(result.ok ? result.body.items : 'failed');
    });
    return () => {
      live = false;
    };
  }, [allowed, attempt]);
  if (!allowed) return <p className="text-sm text-fg-muted">{t('no-access')}</p>;
  const rows = typeof groups === 'string' ? [] : groups;
  const optionOf = (group: CustomerGroup) => ({
    value: group.groupId,
    label: group.name,
    description:
      group.memberCount === null ? t('by-conditions') : t('members', { count: group.memberCount }),
    ...(group.archived ? { note: t('archived') } : {}),
  });
  const chosen = rows.find((group) => group.groupId === value);
  return (
    <SearchSelect
      label={t('label')}
      help={t('help')}
      placeholder={t('choose')}
      alwaysSearch
      labels={labels}
      loading={groups === 'loading'}
      {...(groups === 'failed'
        ? {
            loadError: t('failed'),
            onRetry: () => {
              setGroups('loading');
              setAttempt((count) => count + 1);
            },
          }
        : {})}
      {...(error === undefined ? {} : { error })}
      options={rows.filter((group) => !group.archived).map(optionOf)}
      value={
        value === ''
          ? null
          : chosen === undefined
            ? { value, label: t('unknown') }
            : optionOf(chosen)
      }
      onChange={(option) => onChange(option?.value ?? '')}
    />
  );
}
