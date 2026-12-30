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
  SegmentedControl,
  SwitchRow,
  TextField,
  WeeklyHoursFields,
  toast,
  weeklyHoursText,
  useUnsavedChangesGuard,
  type WeeklyHoursProblem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useWeeklyHoursCopy, useWeeklyHoursWords } from '../../i18n/kit-words.tsx';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { formatDay, formatInstant } from '../../catalog/format.ts';
import { formatMinor, inputOf } from '../../price/money.ts';
import { instantOfZoned } from '../../price/zone-time.ts';
import { numberFormat } from '../../shared/intl.ts';
import { problemOf, type DiscountProblem } from '../discount-commands.ts';
import { ruleRows, ruleSentence, type RuleWords } from '../discount-rule.ts';
import {
  DISCOUNTS_HREF,
  DISCOUNTS_WRITE_PATH,
  discountHref,
  discountPath,
  editDiscountHref,
  type DiscountDetail,
  PACK_DATE_KINDS,
  type FormOptions,
} from '../types.ts';
import {
  MAX_BUNDLE_ITEMS,
  MAX_NAME,
  MAX_PRODUCTS,
  approvalOf,
  choosesKind,
  endOfPackDay,
  hasHours,
  hasMinSpend,
  hasRepeats,
  isBundleQuantity,
  isFlash,
  isGift,
  needsProducts,
  previewTerms,
  problemsFromApi,
  problemsOf,
  requestOf,
  type DiscountForm,
  type FormField,
  type FormProblems,
  type TextFieldName,
} from './discount-form.ts';
import { ProductField } from './product-field.tsx';
import { SampleSaleCard } from './sample-sale.tsx';

/** A gift is not named outside its own field. */
const noNames = () => {};

type SaveProblem = DiscountProblem | 'fields' | 'code-taken' | 'switched-off';

/**
 * Create, edit and duplicate a discount on one page (marketing plan PR 0.6): cards for what it
 * gives, its products or its cart, its limits and its dates; beside them the discount in plain
 * words and what the seller receives from a sample sale. The page says before anything is saved
 * whether the discount waits for approval (R4). The type and the code are fixed once it is created.
 */
export function DiscountFormPage({
  initial,
  saved,
  options,
  zone,
  canReadProducts,
  marketId,
  csrfToken,
}: {
  readonly initial: DiscountForm;
  /** The discount that is edited; null for a new one (and for a copy). */
  readonly saved: DiscountDetail | null;
  readonly options: FormOptions;
  /** The IANA zone the times are typed in (`zoneOf`). */
  readonly zone: string;
  readonly canReadProducts: boolean;
  readonly marketId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('discounts');
  const tf = useTranslations('discounts.form');
  const tr = useTranslations('discounts.rule');
  const tl = useTranslations('settings.leave');
  const hoursWords = useWeeklyHoursWords();
  const hoursCopy = useWeeklyHoursCopy();
  const locale = useLocale();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [attempts, setAttempts] = useState(0);
  // What the API found, kept until its field is edited.
  const [refused, setRefused] = useState<FormProblems>({});
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [names, setNames] = useState<Readonly<Record<string, string>>>({});
  const inFlight = useRef(false);
  const body = useRef<HTMLDivElement>(null);

  const { type, kind } = form;
  const { currency } = options;
  const editing = saved !== null;
  const gift = isGift(type);
  const nearExpiry = type === 'NEAR_EXPIRY_SALE';
  const spent = saved?.spentMinor ?? '0';
  const problems = problemsOf(form, options, zone, spent);
  // Mondapac's pause outlasts an edit, so there is no approval to wait for.
  const heldByAdmin = saved?.pausedBy === 'ADMIN';
  const approval = heldByAdmin ? null : approvalOf(form, options);
  // Buyers can get it now: an edit that needs approval takes it away from them until then.
  const live =
    saved !== null &&
    (saved.displayStatus === 'ACTIVE' || saved.displayStatus === 'BUDGET_USED_UP');
  const dirty = !done && JSON.stringify(form) !== JSON.stringify(initial);
  const guard = useUnsavedChangesGuard(
    dirty,
    {
      title: tl('title'),
      message: (info) => tl('message', { count: info.count, page: info.page }),
      stay: tl('stay'),
      leave: tl('leave'),
    },
    { count: 1, page: form.name.trim() || tf('unnamed') },
  );
  const back = editing ? discountHref(saved.id) : DISCOUNTS_HREF;

  // After a Save that failed, the first wrong field takes the focus.
  useEffect(() => {
    if (attempts === 0) return;
    body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);

  const money = (minor: string) => formatMinor(minor, currency, locale);
  const percent = (bps: number) =>
    numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);

  function change(patch: Partial<DiscountForm>, ...fields: FormField[]) {
    setForm((current) => ({ ...current, ...patch }));
    setProblem((current) => (current === 'fields' || current === 'code-taken' ? null : current));
    setRefused((current) => {
      const rest = { ...current };
      for (const field of fields) delete rest[field];
      return rest;
    });
  }
  const errorOf = (field: FormField): string | undefined => {
    const found =
      refused[field] ?? (attempts > 0 || touched.has(field) ? problems[field] : undefined);
    return found === undefined
      ? undefined
      : tf(`error.${found}`, {
          example: inputOf('2500', currency),
          spent: money(spent),
          max: percent(options.sellerMaxDiscountBps),
        });
  };
  /** The wiring of a text field: its value, its error, and when it may start to complain. */
  const text = (field: TextFieldName) => ({
    value: form[field],
    error: errorOf(field),
    autoComplete: 'off',
    onBlur: () =>
      setTouched((current) => (current.has(field) ? current : new Set(current).add(field))),
    onChange: (event: { target: { value: string } }) =>
      change({ [field]: event.target.value }, field),
  });
  // Shown after a Save that failed: while the fields are being filled in, half of it is no mistake.
  const hoursProblem = (refused.hours ??
    (attempts > 0 ? problems.hours : undefined) ??
    null) as WeeklyHoursProblem | null;
  const optional = { optionalLabel: tf('optional') };
  const amount = (field: TextFieldName) => ({
    ...text(field),
    inputMode: 'decimal' as const,
    dir: 'ltr',
  });
  const whole = (field: TextFieldName) => ({ ...text(field), inputMode: 'numeric' as const });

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
    const request = requestOf(form, options, zone, saved);
    const result = editing
      ? await callApi<DiscountDetail>(
          'PATCH',
          discountPath(saved.id),
          { ...request, expectedUpdatedAt: saved.updatedAt },
          csrfToken,
        )
      : await callApi<DiscountDetail>('POST', DISCOUNTS_WRITE_PATH, request, csrfToken);
    inFlight.current = false;
    setSaving(false);
    if (result.ok) {
      setDone(true);
      toast.success(tf(editing ? 'saved' : 'created', { name: form.name.trim() }));
      router.push(discountHref(result.body.id));
      return;
    }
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
    if (failure.code === 'validation.failed') {
      const {
        problems: found,
        unplaced,
        switchedOff,
      } = problemsFromApi(failure.details?.fields ?? [], kind);
      setProblem(
        switchedOff
          ? 'switched-off'
          : unplaced || Object.keys(found).length === 0
            ? 'generic'
            : 'fields',
      );
      showProblems(found);
      return;
    }
    setProblem(problemOf(failure));
  }

  const terms = previewTerms(form, options, zone);
  const words: RuleWords = {
    t: (key, values) => tr(key, values),
    money,
    percent,
    hours: (hours) => weeklyHoursText(hours, locale, hoursWords),
    day: (date) => formatDay(date, locale),
  };
  const when = (local: string) => {
    const instant = instantOfZoned(local, zone);
    return instant === null ? null : formatInstant(instant, locale, zone);
  };
  const nameOf = (productId: string) => names[productId] ?? tf('products.unnamed');
  const productField = (field: 'productIds' | 'bundle') => {
    const bundle = field === 'bundle';
    const ids = bundle ? form.bundle.map((item) => item.productId) : form.productIds;
    return (
      <ProductField
        label={tf(bundle ? 'products.label-bundle' : gift ? 'gift.products' : 'products.label')}
        help={tf(
          bundle
            ? 'products.help-bundle'
            : needsProducts(type)
              ? 'products.help-required'
              : gift
                ? 'gift.products-help'
                : 'products.help',
        )}
        error={errorOf(field)}
        ids={ids}
        max={bundle ? MAX_BUNDLE_ITEMS : MAX_PRODUCTS}
        allowed={canReadProducts}
        disabled={saving}
        marketId={marketId}
        onNames={setNames}
        onChange={(next) =>
          change(
            bundle
              ? {
                  bundle: next.map(
                    (productId) =>
                      form.bundle.find((item) => item.productId === productId) ?? {
                        productId,
                        quantity: '1',
                      },
                  ),
                }
              : { productIds: next },
            field,
          )
        }
      />
    );
  };

  return (
    <div className="flex flex-col gap-4" ref={body}>
      <BackLink href={back} label={tf(editing ? 'back-one' : 'back')} />
      <PageHeader
        title={editing ? tf('title-edit') : tf('title-new', { type: t(`type.${type}`) })}
      />
      {heldByAdmin ? <Banner tone="attention">{tf('stays-paused')}</Banner> : null}
      {approval === null ? null : (
        <Banner tone="attention" title={tf('approval.title')}>
          <p>
            {approval === 'NEW_SELLER'
              ? tf('approval.new-seller', { days: options.newSellerDays })
              : tf(gift ? 'approval.high-gift' : 'approval.high-discount', {
                  percent: percent(options.approvalAboveBps),
                })}
          </p>
          {live ? <p>{tf('approval.live')}</p> : null}
        </Banner>
      )}
      {!editing && options.activeCount >= options.maxActive ? (
        <Banner tone="attention">{tf('full', { max: options.maxActive })}</Banner>
      ) : null}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <form
          id="discount-form"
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
              help={tf(form.type === 'STORE_FOLLOWER' ? 'name.help-followers' : 'name.help')}
              maxLength={MAX_NAME}
              {...text('name')}
            />
            {editing ? (
              <>
                <p className="text-sm text-fg-muted">
                  {tf(form.code === '' ? 'locked' : 'locked-code')}
                </p>
                <DataList
                  missing=""
                  rows={[
                    { label: tf('type'), value: t(`type.${type}`) },
                    ...(form.code === ''
                      ? []
                      : [{ label: tf('code.label'), value: <span dir="ltr">{form.code}</span> }]),
                  ]}
                />
              </>
            ) : type === 'CART_CODE' ? (
              <TextField
                label={tf('code.label')}
                help={tf('code.help')}
                maxLength={32}
                dir="ltr"
                spellCheck={false}
                {...text('code')}
                onChange={(event) => change({ code: event.target.value.toUpperCase() }, 'code')}
              />
            ) : null}
          </Card>

          <Card title={tf(gift ? 'gift.title' : 'discount')}>
            {gift ? (
              <>
                <p className="text-sm text-fg-muted">{tf('gift.body')}</p>
                <ProductField
                  label={tf('gift.product')}
                  help={tf('gift.product-help')}
                  error={errorOf('giftProductId')}
                  noAccess={form.giftProductId === '' ? tf('gift.no-access') : undefined}
                  ids={form.giftProductId === '' ? [] : [form.giftProductId]}
                  max={1}
                  allowed={canReadProducts}
                  disabled={saving}
                  marketId={marketId}
                  onNames={noNames}
                  onChange={([giftProductId = '']) => change({ giftProductId }, 'giftProductId')}
                />
              </>
            ) : null}
            {type === 'BUNDLE' ? productField('bundle') : null}
            {type === 'BUNDLE' && form.bundle.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {form.bundle.map((item) => (
                  <TextField
                    key={item.productId}
                    label={tf('bundle-quantity', { name: nameOf(item.productId) })}
                    inputMode="numeric"
                    autoComplete="off"
                    value={item.quantity}
                    error={isBundleQuantity(item.quantity) ? undefined : errorOf('bundleQuantity')}
                    disabled={!canReadProducts}
                    onChange={(event) =>
                      change(
                        {
                          bundle: form.bundle.map((row) =>
                            row.productId === item.productId
                              ? { ...row, quantity: event.target.value }
                              : row,
                          ),
                        },
                        'bundle',
                        'bundleQuantity',
                      )
                    }
                  />
                ))}
              </div>
            ) : null}
            {choosesKind(type) ? (
              <SegmentedControl
                label={tf('kind.label')}
                value={kind}
                options={[
                  { value: 'PERCENT', label: tf('kind.PERCENT') },
                  { value: 'FIXED', label: tf('kind.FIXED') },
                ]}
                onChange={(next) =>
                  change({ kind: next === 'FIXED' ? 'FIXED' : 'PERCENT' }, 'percent', 'amount')
                }
              />
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              {type === 'BUY_X_GET_Y' ? (
                <>
                  <TextField label={tf('buy-qty')} {...whole('buyQty')} />
                  <TextField label={tf('get-qty')} help={tf('get-help')} {...whole('getQty')} />
                </>
              ) : null}
              {gift ? (
                <>
                  <TextField
                    label={tf('gift.units')}
                    help={tf('gift.units-help')}
                    {...whole('getQty')}
                  />
                  <TextField
                    label={tf('gift.price', { currency })}
                    help={tf('gift.price-help')}
                    {...amount('amount')}
                  />
                  <TextField
                    label={tf('min-spend', { currency })}
                    help={tf('gift.min-spend-help')}
                    {...amount('minSpend')}
                  />
                </>
              ) : type === 'MULTI_BUY' ? (
                <>
                  <TextField label={tf('group-qty')} {...whole('groupQty')} />
                  <TextField label={tf('group-price', { currency })} {...amount('groupPrice')} />
                </>
              ) : kind === 'PERCENT' ? (
                <TextField
                  label={tf(type === 'BUY_X_GET_Y' ? 'percent-get' : 'percent')}
                  {...(type === 'BUY_X_GET_Y' ? { help: tf('percent-get-help') } : {})}
                  {...amount('percent')}
                />
              ) : (
                <TextField
                  label={tf(type === 'BUNDLE' ? 'amount-bundle' : 'amount', { currency })}
                  {...amount('amount')}
                />
              )}
            </div>
            {approval === null && !gift && (kind === 'FIXED' || type === 'MULTI_BUY') ? (
              <p className="text-sm text-fg-muted">
                {tf('held', { percent: percent(options.approvalAboveBps) })}
              </p>
            ) : null}
            {type === 'BUNDLE' ? null : productField('productIds')}
            {type === 'NEW_CUSTOMERS' ? (
              <p className="text-sm text-fg-muted">{tf('new-customers')}</p>
            ) : null}
            {type === 'RETURNING_CUSTOMERS' ? (
              <TextField
                label={tf('min-days.label')}
                help={tf('min-days.help')}
                {...whole('minDays')}
              />
            ) : null}
            {type === 'STORE_FOLLOWER' ? (
              <p className="text-sm text-fg-muted">{tf('followers')}</p>
            ) : null}
          </Card>

          {nearExpiry ? (
            <Card title={tf('pack-date.title')}>
              <p className="text-sm text-fg-muted">
                {tf(editing ? 'pack-date.locked' : 'pack-date.body')}
              </p>
              {editing ? (
                <DataList
                  missing=""
                  rows={[
                    {
                      label: tr(`label.${form.packKind}`),
                      value: formatDay(form.packDate, locale),
                    },
                  ]}
                />
              ) : (
                <>
                  <div className="flex flex-col gap-1">
                    <span aria-hidden="true" className="text-sm font-medium">
                      {tf('pack-date.kind')}
                    </span>
                    <SegmentedControl
                      label={tf('pack-date.kind')}
                      value={form.packKind}
                      options={PACK_DATE_KINDS.map((value) => ({
                        value,
                        label: tr(`label.${value}`),
                      }))}
                      onChange={(next) =>
                        change({ packKind: next === 'BEST_BEFORE' ? next : 'USE_BY' }, 'packKind')
                      }
                    />
                    {errorOf('packKind') === undefined ? null : (
                      <p role="alert" className="text-sm text-critical-fg">
                        {errorOf('packKind')}
                      </p>
                    )}
                  </div>
                  <TextField
                    type="date"
                    label={tf('pack-date.date')}
                    help={tf('pack-date.date-help')}
                    {...text('packDate')}
                    onChange={(event) => {
                      const packDate = event.target.value;
                      // The sale ends with the day on the pack until the seller types another end.
                      const follows =
                        form.endsAt === '' || form.endsAt === endOfPackDay(form.packDate);
                      change(
                        { packDate, ...(follows ? { endsAt: endOfPackDay(packDate) } : {}) },
                        'packDate',
                        'endsAt',
                      );
                    }}
                  />
                </>
              )}
            </Card>
          ) : null}

          <Card title={tf('limits')}>
            <div className="grid gap-4 sm:grid-cols-2">
              {!gift && (hasMinSpend(type) || initial.minSpend !== '') ? (
                <TextField
                  label={tf('min-spend', { currency })}
                  {...optional}
                  {...amount('minSpend')}
                />
              ) : null}
              {isFlash(type) ? (
                <TextField
                  label={tf('unit-limit.label')}
                  help={tf(nearExpiry ? 'unit-limit.help-pack' : 'unit-limit.help')}
                  {...whole('unitLimit')}
                />
              ) : null}
              {hasRepeats(type) ? (
                <TextField
                  label={tf('repeats.label')}
                  help={tf('repeats.help')}
                  {...optional}
                  {...whole('repeats')}
                />
              ) : null}
              {gift ? null : (
                <TextField
                  label={tf('max-per-order', { currency })}
                  {...optional}
                  {...amount('maxPerOrder')}
                />
              )}
              {kind === 'PERCENT' && initial.cap !== '' ? (
                <TextField label={tf('cap', { currency })} {...optional} {...amount('cap')} />
              ) : null}
              <TextField
                label={tf('budget.label', { currency })}
                help={
                  editing && spent !== '0'
                    ? tf('budget.help-spent', { spent: money(spent) })
                    : tf('budget.help')
                }
                {...optional}
                {...amount('budget')}
              />
              <TextField label={tf('total-uses')} {...optional} {...whole('totalUses')} />
              {type === 'NEW_CUSTOMERS' ? null : (
                <TextField
                  label={tf('uses-per-customer')}
                  {...optional}
                  {...whole('usesPerCustomer')}
                />
              )}
            </div>
            <SwitchRow
              label={tf('combine.label')}
              help={tf('combine.help')}
              checked={form.combinable}
              onCheckedChange={(combinable) => change({ combinable })}
            />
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
                help={tf(nearExpiry ? 'ends-pack' : isFlash(type) ? 'ends-required' : 'ends-help')}
                {...(isFlash(type) ? {} : optional)}
                {...text('endsAt')}
              />
            </div>
            {hasHours(type) ? (
              <WeeklyHoursFields
                value={form.hours}
                zone={options.hoursTimeZone}
                savedZone={saved?.hours?.timeZone ?? null}
                problem={hoursProblem}
                copy={hoursCopy}
                locale={locale}
                onChange={(hours) => change({ hours }, 'hours')}
              />
            ) : null}
          </Card>
        </form>

        <div className="flex min-w-0 flex-col gap-4">
          <Card title={tf('summary.title')}>
            {terms === null ? (
              <p className="text-fg-muted">{tf(gift ? 'summary.empty-gift' : 'summary.empty')}</p>
            ) : (
              <>
                <p className="font-medium wrap-anywhere">{ruleSentence(terms, words)}</p>
                <DataList
                  variant="stacked"
                  missing={t('detail.no-end')}
                  rows={[
                    ...ruleRows(terms, words).map((row) => ({
                      label: tr(`label.${row.key}`),
                      value: <span className="wrap-anywhere">{row.value}</span>,
                    })),
                    {
                      label: t('detail.budget'),
                      value: terms.budgetMinor === null ? tr('no-limit') : money(terms.budgetMinor),
                    },
                    { label: t('detail.starts'), value: when(form.startsAt) ?? tf('not-set') },
                    { label: t('detail.ends'), value: when(form.endsAt) },
                  ]}
                />
              </>
            )}
            <p className="text-sm text-fg-muted">{tf('summary.pays')}</p>
          </Card>
          <SampleSaleCard
            form={form}
            options={options}
            nameOf={nameOf}
            csrfToken={csrfToken}
            onProblems={showProblems}
            request={() => {
              // A name is not needed for a sample.
              const named = form.name.trim() === '' ? { ...form, name: tf('unnamed') } : form;
              if (Object.keys(problemsOf(named, options, zone, spent)).length > 0) {
                setAttempts((count) => count + 1);
                return null;
              }
              return requestOf(named, options, zone, saved);
            }}
          />
        </div>
      </div>
      {problem === null ? null : (
        <Banner tone="critical">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{tf(`problem.${problem}`)}</span>
            {problem === 'changed' && editing ? (
              <LinkButton variant="secondary" href={editDiscountHref(saved.id)}>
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
          onClick={() => guard.confirm(() => router.push(back))}
        >
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" form="discount-form" loading={saving}>
          {tf(approval !== null ? 'send' : editing ? 'save' : 'create')}
        </Button>
      </FormActionBar>
      {dirty ? guard.dialog : null}
    </div>
  );
}
