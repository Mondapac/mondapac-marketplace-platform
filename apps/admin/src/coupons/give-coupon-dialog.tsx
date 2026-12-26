'use client';

import {
  Banner,
  Button,
  Dialog,
  LoadError,
  RadioGroup,
  SearchSelect,
  Select,
  SkeletonRows,
  TextAreaField,
  TextField,
  toast,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useSelectLabels } from '../attributes/select-labels.ts';
import { localToInstant } from '../content/slides/zone-time.ts';
import { searchOf } from '../customers/list-types.ts';
import type { AdminOrderPage, AdminOrderRow } from '../orders/types.ts';
import { shortDateInZone, shortInstantInZone } from '../shared/format.ts';
import { partsText } from '../shared/intl.ts';
import { MoneyField } from '../wallet/money-field.tsx';
import {
  exampleAmount,
  formatMinor,
  isMore,
  parseAmount,
  sumMinor,
  timesMinor,
  type AmountParse,
} from '../wallet/money.ts';
import { isRefused, problemOf, useCouponCommand, type CouponProblem } from './coupon-commands.ts';
import { useRewardText } from './coupon-words.tsx';
import {
  APOLOGY_REASONS,
  COUPON_NOTE_MAX,
  COUPON_USES_MAX,
  type ApologyOptions,
  type CouponPromotion,
  type GiftOptions,
  type GiveKind,
} from './types.ts';
import { useRead, useSearchOptions } from './use-options.ts';

/** A customer as the dropdown and the customer's own page name them. */
export interface CouponCustomer {
  readonly accountId: string;
  readonly name: string;
}

type Field = 'customer' | 'promotion' | 'order' | 'amount' | 'reason' | 'note' | 'uses' | 'ends';
type Errors = Partial<Record<Field, string>>;
/** The field of the form that a field of the request belongs to. */
const FIELD_OF: Readonly<Record<string, Field>> = {
  customerAccountId: 'customer',
  promotionId: 'promotion',
  orderId: 'order',
  amountMinor: 'amount',
  reason: 'reason',
  note: 'note',
  maxUses: 'uses',
  endsAt: 'ends',
};
/** The refusals of the API that have words of their own; any other reads as the field's `value`. */
const SERVER_ERRORS: ReadonlySet<string> = new Set([
  'customer.not-found',
  'order.not-found',
  'order.not-paid',
  'amount.too-much',
  'note.required',
  'ends.past',
  'ends.after-promotion',
]);

/**
 * Give one customer a coupon (marketing plan PR 1.4): a gift, or an apology for a paid order. The
 * promotion says what the coupon is good for. An apology names the order, the amount and the reason.
 * The form says beforehand whether the coupon is within the limits; the server decides. While the
 * tax ruling is open only test promotions are offered, and the form says so.
 */
export function GiveCouponDialog({
  kinds,
  customer: fixed,
  csrfToken,
  onClose,
  onDone,
}: {
  /** What the admin may give, at least one. */
  readonly kinds: readonly GiveKind[];
  /** Set on the customer's own page; null asks for the customer. */
  readonly customer: CouponCustomer | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('coupons.give');
  const [kind, setKind] = useState<GiveKind>(kinds[0] ?? 'gift');
  const [customer, setCustomer] = useState<CouponCustomer | null>(fixed);
  // Held here, not in the form: its button and what it says about the answer change in one render, so
  // a button never drops a click because it still shows the request that has already been answered.
  const command = useCouponCommand(csrfToken);
  const { pending } = command;
  const [canSubmit, setCanSubmit] = useState(false);
  const [needsApproval, setNeedsApproval] = useState(false);

  return (
    <Dialog
      open
      size="form"
      title={fixed === null ? t('title') : t('title-for', { name: fixed.name })}
      onClose={() => (pending ? undefined : onClose())}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form="give-coupon" loading={pending} disabled={!canSubmit}>
            {t(`action.${needsApproval ? 'approval' : kind}`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {kinds.length < 2 ? null : (
          <RadioGroup
            legend={t('kind.legend')}
            name="coupon-kind"
            value={kind}
            disabled={pending}
            options={kinds.map((value) => ({
              value,
              label: t(`kind.${value}`),
              help: t(`kind.${value}-help`),
            }))}
            onChange={(value) => setKind(value as GiveKind)}
          />
        )}
        <GiveForm
          key={kind}
          kind={kind}
          customer={customer}
          fixedCustomer={fixed !== null}
          csrfToken={csrfToken}
          onCustomer={setCustomer}
          command={command}
          onReady={setCanSubmit}
          onNeedsApproval={setNeedsApproval}
          onDone={onDone}
        />
      </div>
    </Dialog>
  );
}

function GiveForm({
  kind,
  customer,
  fixedCustomer,
  csrfToken,
  onCustomer,
  command,
  onReady,
  onNeedsApproval,
  onDone,
}: {
  readonly kind: GiveKind;
  readonly customer: CouponCustomer | null;
  readonly fixedCustomer: boolean;
  readonly csrfToken: string;
  readonly onCustomer: (customer: CouponCustomer | null) => void;
  readonly command: ReturnType<typeof useCouponCommand>;
  /** There is something to send: the options are read and hold a promotion. */
  readonly onReady: (ready: boolean) => void;
  /** It goes to a second admin first: the button says so. */
  readonly onNeedsApproval: (needed: boolean) => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('coupons.give');
  const tc = useTranslations('coupons');
  const tl = useTranslations('load');
  const locale = useLocale();
  const labels = useSelectLabels();
  const rewardText = useRewardText();
  const { read, retry } = useRead<GiftOptions | ApologyOptions>(
    kind === 'gift'
      ? 'promotions/admin/coupon-options'
      : 'promotions/admin/apology-coupons/options',
  );
  const [promotion, setPromotion] = useState<CouponPromotion | null>(null);
  const [order, setOrder] = useState<SearchSelectOption | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [uses, setUses] = useState('1');
  const [ends, setEnds] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<CouponProblem | null>(null);
  /** Counts the refusals: each one moves the focus to what it says, and typing does not. */
  const [refusals, setRefusals] = useState(0);
  /** The API said that this gift is above a limit: it counts earlier ones that the form cannot see. */
  const [serverOver, setServerOver] = useState(false);
  const key = useRef<{ readonly value: string; readonly signature: string } | null>(null);
  const alert = useRef<HTMLDivElement>(null);
  const options = read.state === 'ready' ? read.body : null;
  const ready = options !== null && options.promotions.length > 0;

  useEffect(() => onReady(ready), [onReady, ready]);
  useEffect(() => {
    if (refusals > 0) alert.current?.focus();
  }, [refusals]);

  if (read.state === 'loading') return <SkeletonRows label={t('loading')} rows={4} />;
  if (options === null) {
    return (
      <LoadError
        message={t(read.state === 'hidden' ? 'no-access' : 'load-failed')}
        retryLabel={tl('retry')}
        onRetry={() => void retry()}
      />
    );
  }
  const { currency, timeZone: zone } = options;
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const most = promotion?.reward.amountMinor ?? null;
  const typed = parseAmount(amount, currency);
  const change = (field: Field, set: () => void) => {
    set();
    if (field !== 'note' && field !== 'ends') setServerOver(false);
    setErrors((now) => {
      const next = { ...now };
      delete next[field];
      return next;
    });
  };
  const count = /^[0-9]{1,4}$/.test(uses.trim()) ? Number(uses) : 0;
  const isCount = count >= 1 && count <= COUPON_USES_MAX;
  /** The most the coupon can cost, which is what the limits count; null while that is not known. */
  const worth = ((): string | null => {
    if (kind === 'apology') return typed.ok ? typed.minor : null;
    const own = most !== null && amount.trim() !== '';
    const perUse = own ? (typed.ok ? typed.minor : null) : (promotion?.perUseMinor ?? null);
    return perUse === null || !isCount ? null : timesMinor(perUse, count);
  })();
  const isGift = 'perCustomerMonthlyMinor' in options;
  const each = isGift ? options.perCustomerMonthlyMinor : options.perOrderMinor;
  /** Advisory: earlier coupons for the same order or customer count too, and the server decides. */
  const over =
    worth === null
      ? null
      : isMore(worth, each)
        ? isGift
          ? 'CUSTOMER'
          : 'ORDER'
        : isMore(sumMinor(options.usedInMonthMinor, worth), options.monthlyMinor)
          ? 'MONTH'
          : 'none';
  const needsApproval = serverOver || (over !== null && over !== 'none');
  const needsNote = isGift ? needsApproval : reason === 'OTHER';
  const noteError = (code: 'required' | 'value') =>
    t(`error.note.${isGift && code === 'required' ? 'required-gift' : code}`);

  function check(): { readonly errors: Errors; readonly body: Record<string, unknown> } {
    const next: Errors = {};
    const amountOf = (parsed: AmountParse): string | undefined => {
      if (!parsed.ok) {
        next.amount = t(`error.amount.${parsed.problem}`, { example: exampleAmount(currency) });
        return undefined;
      }
      if (most !== null && isMore(parsed.minor, most)) {
        next.amount = t('error.amount.too-much', { most: money(most) });
      }
      return parsed.minor;
    };
    if (customer === null) next.customer = t('error.customer.value');
    if (promotion === null) next.promotion = t('error.promotion.value');
    const body: Record<string, unknown> = { customerAccountId: customer?.accountId };
    const words = note.trim();
    if (words === '' && needsNote) next.note = noteError('required');
    else if ([...words].length > COUPON_NOTE_MAX) next.note = noteError('value');
    if (words !== '') body['note'] = words;
    if (kind === 'apology') {
      if (order === null) next.order = t('error.order.value');
      if (reason === '') next.reason = t('error.reason.value');
      Object.assign(body, {
        orderId: order?.value,
        promotionId: promotion?.id,
        amountMinor: amountOf(typed),
        reason,
      });
    } else {
      if (!isCount) next.uses = t('error.uses.value', { max: COUPON_USES_MAX });
      body['maxUses'] = count;
      // Empty is the promotion's own amount; a percentage has none to change.
      if (most !== null && amount.trim() !== '') body['amountMinor'] = amountOf(typed);
    }
    if (ends !== '') {
      const instant = localToInstant(ends, zone);
      if (instant === null) next.ends = t('error.ends.value');
      else if (Date.parse(instant) <= Date.now()) next.ends = t('error.ends.past');
      else if (
        promotion !== null &&
        promotion.endsAt !== null &&
        Date.parse(instant) > Date.parse(promotion.endsAt)
      ) {
        next.ends = t('error.ends.after-promotion');
      } else body['endsAt'] = instant;
    }
    return { errors: next, body };
  }

  function refuse(failure: ApiFailure) {
    if (isRefused(failure)) key.current = null;
    const next: Errors = {};
    for (const { path, code } of failure.details?.fields ?? []) {
      const field = FIELD_OF[path];
      if (field === undefined) continue;
      if (kind === 'gift' && field === 'note' && code === 'required') setServerOver(true);
      next[field] =
        field === 'uses'
          ? t('error.uses.value', { max: COUPON_USES_MAX })
          : field === 'amount'
            ? code === 'too-much' && most !== null
              ? t('error.amount.too-much', { most: money(most) })
              : t('error.amount.format', { example: exampleAmount(currency) })
            : field === 'note'
              ? noteError(code === 'required' ? 'required' : 'value')
              : t(`error.${field}.${SERVER_ERRORS.has(`${field}.${code}`) ? code : 'value'}`);
    }
    setErrors(next);
    const named = problemOf(failure);
    setProblem(named === 'check' && Object.keys(next).length === 0 ? 'generic' : named);
    setRefusals((count) => count + 1);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (command.pending) return;
    const checked = check();
    setErrors(checked.errors);
    if (Object.keys(checked.errors).length > 0) {
      setProblem('check');
      setRefusals((count) => count + 1);
      return;
    }
    setProblem(null);
    // The same request keeps its key (a retry after a lost answer); a changed one gets a new key.
    const signature = JSON.stringify([promotion?.id, checked.body]);
    if (key.current?.signature !== signature) {
      key.current = { value: `adm-${crypto.randomUUID()}`, signature };
    }
    const body = { ...checked.body, issueKey: key.current.value };
    const answer = await command.run<{ readonly status?: string }>(
      kind === 'gift'
        ? `promotions/admin/promotions/${encodeURIComponent(promotion!.id)}/coupons`
        : 'promotions/admin/apology-coupons',
      body,
    );
    if (answer.kind === 'silent') return;
    if (answer.kind === 'failed') {
      refuse(answer.failure);
      return;
    }
    key.current = null;
    if (answer.body.status === 'PENDING') {
      toast.info(t('done.waiting', { name: customer!.name }));
    } else toast.success(t(`done.${kind}`, { name: customer!.name }));
    onDone();
  }

  if (options.promotions.length === 0) {
    return (
      <Banner tone="info" title={t('none.title')}>
        {t(options.testModeOnly ? `none.${kind}-test` : `none.${kind}`)}
      </Banner>
    );
  }
  /** What happens when it is sent, under the last field it depends on. */
  const verdictKey = !isGift
    ? over
    : over === 'none'
      ? serverOver
        ? 'earlier-gift'
        : 'none-gift'
      : over === 'MONTH'
        ? 'MONTH-gift'
        : over;
  const verdict =
    verdictKey === null ? null : (
      <Verdict
        needsApproval={needsApproval}
        onNeedsApproval={onNeedsApproval}
        figures={
          isGift
            ? t('over.limits-gift', {
                worth: money(worth ?? '0'),
                customer: money(each),
                month: money(options.monthlyMinor),
                used: money(options.usedInMonthMinor),
              })
            : null
        }
      >
        {t(`over.${verdictKey}`)}
      </Verdict>
    );
  return (
    <form
      id="give-coupon"
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      {options.testModeOnly ? <Banner tone="attention">{tc('test-mode-only')}</Banner> : null}
      {problem === null ? null : (
        <div ref={alert} tabIndex={-1} className="focus:outline-none">
          <Banner tone="critical">{tc(`problem.${problem}`)}</Banner>
        </div>
      )}
      {fixedCustomer ? null : (
        <CustomerField
          value={customer}
          error={errors.customer}
          csrfToken={csrfToken}
          onChange={(next) =>
            change('customer', () => {
              onCustomer(next);
              // The order is one of this customer's.
              setOrder(null);
            })
          }
        />
      )}
      {kind === 'apology' && customer !== null ? (
        <OrderField
          key={customer.accountId}
          accountId={customer.accountId}
          zone={zone}
          value={order}
          error={errors.order}
          onChange={(next) => change('order', () => setOrder(next))}
        />
      ) : null}
      <SearchSelect
        label={t('promotion.label')}
        help={t(`promotion.help-${kind}`)}
        placeholder={t('promotion.choose')}
        labels={labels}
        required
        error={errors.promotion}
        options={options.promotions.map((one) => ({
          value: one.id,
          label: one.name,
          description: partsText(
            [
              rewardText(one.reward, one.currency),
              one.endsAt === null
                ? t('promotion.open')
                : t('promotion.ends', { when: shortInstantInZone(one.endsAt, locale, zone, true) }),
            ],
            locale,
          ),
          ...(one.testMode ? { note: tc('test') } : {}),
        }))}
        value={promotion === null ? null : { value: promotion.id, label: promotion.name }}
        onChange={(option) =>
          change('promotion', () =>
            setPromotion(options.promotions.find((one) => one.id === option?.value) ?? null),
          )
        }
      />
      {kind === 'apology' || most !== null ? (
        <MoneyField
          name="amount"
          label={t(kind === 'gift' ? 'amount.label-optional' : 'amount.label', { currency })}
          help={
            kind === 'gift'
              ? t('amount.help-gift', { most: money(most ?? '0') })
              : t('amount.help-apology', {
                  order: money(each),
                  used: money(options.usedInMonthMinor),
                  month: money(options.monthlyMinor),
                })
          }
          value={amount}
          error={errors.amount}
          onChange={(event) => change('amount', () => setAmount(event.target.value))}
        />
      ) : null}
      {kind === 'apology' ? (
        <>
          {verdict}
          <Select
            label={t('reason.label')}
            placeholder={t('reason.choose')}
            value={reason}
            error={errors.reason}
            options={APOLOGY_REASONS.map((value) => ({
              value,
              label: tc(`apology-reason.${value}`),
            }))}
            onChange={(event) => change('reason', () => setReason(event.target.value))}
          />
        </>
      ) : (
        <TextField
          label={t('uses.label')}
          help={t('uses.help')}
          inputMode="numeric"
          autoComplete="off"
          dir="ltr"
          value={uses}
          error={errors.uses}
          onChange={(event) => change('uses', () => setUses(event.target.value))}
        />
      )}
      {isGift ? verdict : null}
      <TextAreaField
        label={t('note.label')}
        help={t('note.help')}
        {...(needsNote ? {} : { optionalLabel: t('optional') })}
        rows={2}
        maxLength={COUPON_NOTE_MAX}
        value={note}
        error={errors.note}
        onChange={(event) => change('note', () => setNote(event.target.value))}
      />
      <TextField
        type="datetime-local"
        label={t('ends.label')}
        help={t('ends.help', { zone })}
        optionalLabel={t('optional')}
        value={ends}
        error={errors.ends}
        onChange={(event) => change('ends', () => setEnds(event.target.value))}
      />
    </form>
  );
}

interface FoundCustomer {
  readonly accountId: string;
  readonly email: string;
  readonly displayName: string | null;
}
const CHOICES = 20;
/** One full page: a part of an order number is looked for in the customer's latest orders. */
const ORDER_CHOICES = 100;
/** An order number as it is compared: case, dashes and spaces do not matter, O is 0, I and L are 1. */
const orderKey = (text: string): string =>
  text
    .toUpperCase()
    .replace(/[^0-9A-Z]/gu, '')
    .replace(/O/gu, '0')
    .replace(/[IL]/gu, '1');
/** The API finds an order only by its whole number, with or without the seller's part, or its id. */
const isWholeOrderNumber = (text: string): boolean =>
  // "MP" and six characters are the start of a number typed without dashes.
  (!/^\s*MP[\s-]*[0-9A-Z]{6}\s*$/iu.test(text) &&
    /^\s*(?:MP)?[\s-]*[0-9A-Z]{4}[\s-]*[0-9A-Z]{4}(?:[\s-]+[1-9]\d{0,2})?\s*$/iu.test(text)) ||
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(text.trim());
/** The orders a part of a number names; every order the API answered for a whole one or none. */
function ordersOf(orders: readonly AdminOrderRow[], text: string): readonly AdminOrderRow[] {
  if (isWholeOrderNumber(text)) return orders;
  const typed = orderKey(text);
  return orders.filter((row) => orderKey(row.reference).includes(typed));
}

function CustomerField({
  value,
  error,
  csrfToken,
  onChange,
}: {
  readonly value: CouponCustomer | null;
  readonly error: string | undefined;
  readonly csrfToken: string;
  readonly onChange: (customer: CouponCustomer | null) => void;
}) {
  const t = useTranslations('coupons.give.customer');
  const labels = useSelectLabels();
  const ask = useCallback(
    (text: string) => {
      // Shorter text than the list can search shows the newest customers.
      const q = searchOf(text);
      return callApi<{ readonly items: readonly FoundCustomer[] }>(
        'POST',
        'customers/admin/list',
        {
          view: 'all',
          ...(q === undefined ? {} : { q }),
          sort: 'joined',
          direction: 'desc',
          page: 1,
          pageSize: CHOICES,
        },
        csrfToken,
      );
    },
    [csrfToken],
  );
  const found = useSearchOptions(ask, (one: FoundCustomer) => {
    const name = one.displayName?.trim() ?? '';
    return name === ''
      ? { value: one.accountId, label: one.email }
      : { value: one.accountId, label: name, description: one.email };
  });
  return (
    <SearchSelect
      label={t('label')}
      placeholder={t('choose')}
      alwaysSearch
      required
      labels={labels}
      options={found.options}
      {...(found.optionsFor === undefined ? {} : { optionsFor: found.optionsFor })}
      loading={found.loading}
      loadError={found.failed ? t('failed') : undefined}
      onRetry={found.retry}
      onSearch={found.onSearch}
      error={error}
      value={value === null ? null : { value: value.accountId, label: value.name }}
      onChange={(option) =>
        onChange(option === null ? null : { accountId: option.value, name: option.label })
      }
    />
  );
}

/** A paid order of the customer, by its number, the newest first. */
function OrderField({
  accountId,
  zone,
  value,
  error,
  onChange,
}: {
  readonly accountId: string;
  readonly zone: string;
  readonly value: SearchSelectOption | null;
  readonly error: string | undefined;
  readonly onChange: (order: SearchSelectOption | null) => void;
}) {
  const t = useTranslations('coupons.give.order');
  const locale = useLocale();
  const labels = useSelectLabels();
  const ask = useCallback(
    async (text: string) => {
      const query = new URLSearchParams({
        accountId,
        paymentState: 'captured',
        ...(isWholeOrderNumber(text) ? { q: text } : {}),
        page: '1',
        pageSize: String(ORDER_CHOICES),
        paging: 'prev-next',
      });
      const result = await callApi<Pick<AdminOrderPage, 'orders'>>(
        'GET',
        `ordering/admin/orders?${query.toString()}`,
      );
      // The orders list names its rows `orders`, not `items`.
      return result.ok
        ? { ...result, body: { items: ordersOf(result.body.orders, text) } }
        : result;
    },
    [accountId],
  );
  const found = useSearchOptions(ask, (row: AdminOrderRow) => ({
    value: row.orderId,
    label: row.reference,
    description: partsText(
      [
        shortDateInZone(row.createdAt, locale, zone),
        formatMinor(row.total.amount, row.total.currency, locale),
      ],
      locale,
    ),
  }));
  return (
    <SearchSelect
      label={t('label')}
      help={t('help')}
      placeholder={t('choose')}
      alwaysSearch
      required
      labels={{ ...labels, empty: t('empty') }}
      options={found.options}
      {...(found.optionsFor === undefined ? {} : { optionsFor: found.optionsFor })}
      loading={found.loading}
      loadError={found.failed ? t('failed') : undefined}
      onRetry={found.retry}
      onSearch={found.onSearch}
      error={error}
      value={value}
      onChange={onChange}
    />
  );
}

/** Whether it is given at once or waits for a second admin; the button of the dialog says it too. */
function Verdict({
  needsApproval,
  onNeedsApproval,
  figures,
  children,
}: {
  readonly needsApproval: boolean;
  readonly onNeedsApproval: (needed: boolean) => void;
  readonly figures: string | null;
  readonly children: string;
}) {
  useEffect(() => {
    onNeedsApproval(needsApproval);
    return () => onNeedsApproval(false);
  }, [needsApproval, onNeedsApproval]);
  return (
    <div className="flex flex-col gap-2">
      <Banner tone={needsApproval ? 'attention' : 'info'}>{children}</Banner>
      {/* Outside the banner, which is read aloud: the figures change with every key. */}
      {figures === null ? null : <p className="text-sm text-fg-muted">{figures}</p>}
    </div>
  );
}
