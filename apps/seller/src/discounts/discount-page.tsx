'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  DataList,
  LinkButton,
  ListThumb,
  PageHeader,
  toast,
  weeklyHoursText,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useWeeklyHoursWords } from '../i18n/kit-words.tsx';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatDay, formatInstant } from '../catalog/format.ts';
import { formatMinor } from '../price/money.ts';
import { numberFormat } from '../shared/intl.ts';
import { EXCLUSIVE_PERKS_HREF } from '../customers/types.ts';
import { DiscountConfirmDialog } from './discount-dialogs.tsx';
import { BudgetBar, DiscountStatusBadge } from './discount-labels.tsx';
import { ruleRows, ruleSentence, type RuleWords } from './discount-rule.ts';
import { canDuplicate, canEdit, isFormType } from './form/discount-form.ts';
import { useOwnProductNames } from './own-products.ts';
import {
  DISCOUNTS_HREF,
  canPause,
  canResume,
  discountPath,
  duplicateDiscountHref,
  editDiscountHref,
  isForGroups,
  typeOfTerms,
  type DiscountDetail,
} from './types.ts';

/** How many products the page names; the count of all of them is in the rule. */
const SHOWN_PRODUCTS = 25;

/**
 * One discount of the seller (marketing plan PR 0.6): what it does in plain words, where it stands
 * (waiting for approval, paused, not approved, out of budget), how often it was used and what it
 * cost, its products and its dates. Edit, Duplicate, Pause and Resume are here.
 */
export function DiscountPage({
  initial,
  marketId,
  canReadProducts,
  csrfToken,
  timeZone,
}: {
  readonly initial: DiscountDetail;
  readonly marketId: string;
  readonly canReadProducts: boolean;
  readonly csrfToken: string;
  /** The seller's own zone, or null when none was chosen (ADR-0005). */
  readonly timeZone: string | null;
}) {
  const t = useTranslations('discounts');
  const td = useTranslations('discounts.detail');
  const tr = useTranslations('discounts.rule');
  const hoursWords = useWeeklyHoursWords();
  const locale = useLocale();
  const [discount, setDiscount] = useState(initial);
  const [dialog, setDialog] = useState<'pause' | 'resume' | null>(null);
  const [stale, setStale] = useState(false);
  const { currency, displayStatus, pausedBy, budgetMinor, budgetUse, spentMinor, rejection } =
    discount;
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const number = (value: number) => numberFormat(locale, {}).format(value);
  const percent = (bps: number) =>
    numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);
  const words: RuleWords = {
    t: (key, values) => tr(key, values),
    money,
    percent,
    hours: (hours) => weeklyHoursText(hours, locale, hoursWords),
    day: (date) => formatDay(date, locale),
  };

  const forGroups = isForGroups(discount);
  const type = typeOfTerms(discount);
  const goods =
    discount.type === 'BUNDLE'
      ? discount.bundleItems
      : discount.productIds.map((productId) => ({ productId, quantity: 1 }));
  const gift = discount.giftProductId;
  const items = [
    ...(gift === null ? [] : [{ productId: gift, quantity: discount.getQty ?? 1, free: true }]),
    ...goods.map((item) => ({ ...item, free: false })),
  ];
  const shown = items.slice(0, SHOWN_PRODUCTS);
  const names = useOwnProductNames(
    shown.map((item) => item.productId),
    marketId,
    canReadProducts,
  );

  /** Reads the discount again; when it cannot, the page says that what it shows may be old. */
  const refresh = async () => {
    const result = await callApi<DiscountDetail>('GET', discountPath(discount.id));
    if (!result.ok && result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setStale(!result.ok);
    if (result.ok) setDiscount(result.body);
  };

  const notice =
    displayStatus === 'PENDING_APPROVAL'
      ? { tone: 'attention' as const, text: td('waiting') }
      : displayStatus === 'REJECTED'
        ? { tone: 'critical' as const, text: td('rejected') }
        : displayStatus === 'PAUSED' && pausedBy === 'ADMIN'
          ? { tone: 'attention' as const, text: td('paused-by-admin') }
          : displayStatus === 'BUDGET_USED_UP'
            ? { tone: 'attention' as const, text: td('budget-gone') }
            : budgetUse?.level === 'warning' && displayStatus === 'ACTIVE'
              ? {
                  tone: 'attention' as const,
                  text: td('budget-warning', { percent: percent(budgetUse.percent * 100) }),
                }
              : null;

  return (
    <div className="flex flex-col gap-4">
      <BackLink href={DISCOUNTS_HREF} label={td('back')} />
      <PageHeader
        title={discount.name}
        badges={<DiscountStatusBadge status={displayStatus} pausedBy={pausedBy} />}
        actions={
          <>
            {canDuplicate({ type }) && !forGroups ? (
              <LinkButton variant="secondary" href={duplicateDiscountHref(discount.id)}>
                {td('duplicate')}
              </LinkButton>
            ) : null}
            {canEdit({ type, status: displayStatus }) && !forGroups ? (
              <LinkButton variant="secondary" href={editDiscountHref(discount.id)}>
                {td('edit')}
              </LinkButton>
            ) : null}
            {canPause(displayStatus) ? (
              <Button variant="secondary" onClick={() => setDialog('pause')}>
                {td('pause')}
              </Button>
            ) : null}
            {canResume(displayStatus, pausedBy) ? (
              <Button onClick={() => setDialog('resume')}>{td('resume')}</Button>
            ) : null}
          </>
        }
      />
      {stale ? <Banner tone="attention">{td('stale')}</Banner> : null}
      {notice === null ? null : (
        <Banner tone={notice.tone}>
          {displayStatus !== 'REJECTED' || rejection === null ? (
            notice.text
          ) : (
            <span className="flex flex-col gap-1">
              <span>{notice.text}</span>
              <span>
                {td('rejection.reason', {
                  // A reason this panel does not know yet (a newer API) reads as "Other".
                  reason: td(
                    `rejection.${td.has(`rejection.${rejection.reason}`) ? rejection.reason : 'OTHER'}`,
                  ),
                })}
              </span>
              {rejection.note === null ? null : (
                <span className="whitespace-pre-line wrap-anywhere">
                  {td('rejection.note', { note: rejection.note })}
                </span>
              )}
            </span>
          )}
        </Banner>
      )}
      {forGroups ? <Banner tone="info">{td('groups')}</Banner> : null}
      {isFormType(type) ? null : (
        <Banner tone="info">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{td('exclusive')}</span>
            <LinkButton variant="secondary" href={EXCLUSIVE_PERKS_HREF}>
              {td('open-exclusive')}
            </LinkButton>
          </div>
        </Banner>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={td('rule')}>
          <p className="font-medium wrap-anywhere">{ruleSentence(discount, words)}</p>
          <DataList
            missing=""
            rows={[
              { label: td('type'), value: t(`type.${type}`) },
              ...ruleRows(discount, words).map((row) => ({
                label: tr(`label.${row.key}`),
                value: <span className="wrap-anywhere">{row.value}</span>,
              })),
            ]}
          />
        </Card>
        <div className="flex flex-col gap-4">
          <Card title={td('usage')}>
            <DataList
              variant="totals"
              missing=""
              rows={[
                { label: td('orders'), value: number(discount.usesCount) },
                { label: td('given'), value: money(spentMinor), emphasis: true },
              ]}
            />
          </Card>
          <Card title={td('budget')}>
            {budgetMinor === null || budgetUse === null ? (
              <p className="text-fg-muted">{td('budget-none')}</p>
            ) : (
              <BudgetBar
                name={discount.name}
                currency={currency}
                budgetMinor={budgetMinor}
                spentMinor={spentMinor}
                use={budgetUse}
              />
            )}
          </Card>
          <Card title={td('schedule')}>
            <DataList
              missing={td('no-end')}
              rows={[
                {
                  label: td('starts'),
                  value: formatInstant(discount.startsAt, locale, timeZone),
                },
                {
                  label: td('ends'),
                  value:
                    discount.endsAt === null
                      ? null
                      : formatInstant(discount.endsAt, locale, timeZone),
                },
                {
                  label: td('created'),
                  value: formatInstant(discount.createdAt, locale, timeZone),
                },
              ]}
            />
          </Card>
        </div>
      </div>
      {items.length === 0 || !canReadProducts ? null : (
        <Card title={td('products')}>
          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map(({ productId, quantity, free }) => {
              const product = names.known.get(productId);
              return (
                <li
                  key={`${productId}${free ? '-gift' : ''}`}
                  className="flex min-w-0 items-center gap-3"
                >
                  <ListThumb src={product?.image ?? null} />
                  <span className="min-w-0 wrap-anywhere">
                    {product?.label ??
                      t(
                        names.missing.has(productId)
                          ? 'form.products.gone'
                          : names.failed
                            ? 'form.products.unknown'
                            : 'form.products.loading-one',
                      )}
                    {quantity === 1 ? null : (
                      <span className="text-fg-muted"> × {number(quantity)}</span>
                    )}
                    {free ? <span className="text-fg-muted"> {td('product-gift')}</span> : null}
                  </span>
                </li>
              );
            })}
          </ul>
          {items.length > shown.length ? (
            <p className="text-sm text-fg-muted">
              {td('more-products', { count: items.length - shown.length })}
            </p>
          ) : null}
        </Card>
      )}
      {dialog === null ? null : (
        <DiscountConfirmDialog
          kind={dialog}
          discount={{ id: discount.id, name: discount.name, status: displayStatus }}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onStale={() => void refresh()}
          onDone={() => {
            setDialog(null);
            toast.success(t(`done.${dialog}`, { name: discount.name }));
            void refresh();
          }}
        />
      )}
    </div>
  );
}
