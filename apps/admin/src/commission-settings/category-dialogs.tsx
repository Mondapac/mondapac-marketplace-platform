'use client';

import { Banner, Button, Dialog, SearchSelect, Select, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ApiFailure } from '../api/client.ts';
import { useSelectLabels } from '../attributes/select-labels.ts';
import { ReasonField, useFirstProblem } from '../dated-settings/reason-field.tsx';
import { percentInput, reasonProblem, startInMarket } from '../tax/rates.ts';
import { useTaxCall } from '../tax/use-tax-call.ts';
import {
  CATEGORIES_PREVIEW_PATH,
  CATEGORIES_VERSIONS_PATH,
  type CategoriesPage,
  type CategoryDifference,
  type CategoryPreview,
  type NextDifference,
} from './category-types.ts';
import {
  differenceOf,
  hasParent,
  kindOf,
  pointsInput,
  rateWith,
  takesPoints,
  useDifferenceWords,
  type DifferenceKind,
} from './category-values.ts';
import { dayInWords, Line, RefusalBanner, useFirstField } from './change-parts.tsx';
import { SellersInTheWay } from './commission-dialogs.tsx';
import { commissionProblemOf, isOutdated } from './errors.ts';
import { isStartDay, StartField, type ChosenStart } from './start-field.tsx';
import { COMMISSION_CANCEL_ACTION, COMMISSION_SCHEDULE_ACTION } from './types.ts';

const HOURS_A_DAY = 24;

interface DialogProps {
  readonly page: CategoriesPage;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Reads the page again; false when that failed. */
  readonly onReload: () => Promise<boolean>;
}

/**
 * Gives a category a commission difference, another one, or takes it away, in two steps like every
 * change of the commission: the points and their start, then the rate sellers really pay from then on, a
 * reason and a two-step code that works for exactly this change. The server decides which way it goes
 * and how long it waits.
 */
export function CategoryChangeDialog({
  page,
  categoryId: opened,
  csrfToken,
  onClose,
  onReload,
}: DialogProps & {
  /** Null: the admin chooses the category first. */
  readonly categoryId: string | null;
}) {
  const t = useTranslations('commission-settings.categories');
  const shared = useTranslations('commission-settings');
  const errors = useTranslations('commission-settings.error');
  const locale = useLocale();
  const selectLabels = useSelectLabels();
  const { now, timeZone, maxDifferenceBps } = page;
  const { percent, differenceText } = useDifferenceWords();
  /** What stands in the way, when the server says so. */
  const [inTheWay, setInTheWay] = useState<ApiFailure['details']>();
  const { send, pending, problem, clear } = useTaxCall(csrfToken, (failure) => {
    setInTheWay(failure.details);
    return commissionProblemOf(failure);
  });
  const known = (id: string | null) => page.differences.find((row) => row.categoryId === id);
  const [categoryId, setCategoryId] = useState(opened);
  const [kind, setKind] = useState<DifferenceKind | ''>(() => {
    const own = known(opened)?.differenceBps ?? null;
    // No product counts in it any more: its difference can only be taken away.
    if (known(opened)?.inUse === false) return 'none';
    return own === null ? '' : kindOf(own);
  });
  const [points, setPoints] = useState(() => pointsInput(known(opened)?.differenceBps ?? null));
  const [start, setStart] = useState<ChosenStart>(null);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState<{
    readonly preview: CategoryPreview;
    /** The start it was checked for, which the code is given for too. */
    readonly startsOn: ChosenStart;
  } | null>(null);
  const [tries, setTries] = useState(0);
  const [confirms, setConfirms] = useState(0);
  const [backs, setBacks] = useState(0);
  const form = useFirstProblem(checked === null ? tries : confirms);
  useFirstField(form, backs);
  const top = useRef<HTMLDivElement>(null);
  // The second step takes the place of the first: a screen reader starts at what changes.
  useEffect(() => {
    if (checked !== null) top.current?.focus();
  }, [checked]);

  // Nothing else on the form moves then: on a phone the message would stay out of sight.
  const sameNote = useRef<HTMLDivElement>(null);
  useEffect(() => sameNote.current?.focus(), [tries]);

  const options = useMemo(() => {
    const waiting = new Set(
      page.differences.filter(({ next }) => next !== null).map(({ categoryId: id }) => id),
    );
    return page.categories.map(({ id, path }) => ({
      value: id,
      label: path,
      ...(waiting.has(id) ? { disabled: true, note: t('has-next') } : {}),
    }));
  }, [page, t]);

  const tried = tries > 0;
  const row = known(categoryId);
  const own = row?.differenceBps ?? null;
  const chosen = page.categories.find(({ id }) => id === categoryId);
  const path = chosen?.path ?? row?.path ?? null;
  const difference = differenceOf(kind, points, maxDifferenceBps);
  const same = categoryId !== null && difference !== undefined && difference === own;
  const kinds: readonly DifferenceKind[] = (['higher', 'lower', 'general', 'none'] as const).filter(
    (one) => {
      if (row?.inUse === false) return one === 'none';
      // At the top of the tree nothing is above: "the general rate" and "no difference" are one thing.
      if (one === 'general') return own === 0 || (path !== null && hasParent(path));
      return one !== 'none' || own !== null;
    },
  );

  /** What the points make of the general rate, and when the limit of a rate stops them. */
  const makes = (points: number) => {
    const rate = rateWith(page, points);
    const asked = page.generalRateBps + points;
    const key = asked > rate ? 'points-over' : asked < rate ? 'points-under' : 'points-make';
    return t(key, {
      general: percent(page.generalRateBps),
      points: percentInput(Math.abs(points)),
      count: Math.abs(points) / 100,
      rate: percent(rate),
    });
  };

  const changeFrom = (startsOn: ChosenStart) => ({
    categoryId,
    differenceBps: difference,
    startsOn,
    followsId: row?.versionId ?? null,
  });

  async function check(startsOn = start) {
    setTries((n) => n + 1);
    if (categoryId === null || difference === undefined || same) return;
    if (!isStartDay(startsOn, now, timeZone)) return;
    const ask = (day: ChosenStart) =>
      send<CategoryPreview>('POST', CATEGORIES_PREVIEW_PATH, changeFrom(day));
    const shown = await ask(startsOn);
    if (shown === null) return;
    if (startsOn !== null || !shown.tooEarly) return setChecked({ preview: shown, startsOn });
    // As soon as it may, and it has to wait: checked again for the day it then starts on.
    const later = await ask(shown.earliestDay);
    if (later !== null) setChecked({ preview: later, startsOn: shown.earliestDay });
  }

  /** The first day the change may start on, checked at once: the code is for that start. */
  function pickEarliest(earliest: string) {
    setStart(earliest);
    void check(earliest);
  }

  async function confirm({ preview, startsOn }: NonNullable<typeof checked>) {
    setConfirms((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const done = await send(
      'POST',
      CATEGORIES_VERSIONS_PATH,
      { ...changeFrom(startsOn), reason: reason.trim() },
      { actionKey: COMMISSION_SCHEDULE_ACTION, subject: preview.subject },
    );
    if (done === null) return;
    onClose();
    toast.success(shared('done-scheduled', { name: preview.categoryPath }));
    await onReload();
  }

  const reload = (
    <Button onClick={() => void onReload().then((read) => read && onClose())}>
      {shared('reload')}
    </Button>
  );
  const refusal =
    problem === null ? null : (
      <RefusalBanner>
        {errors(problem, {
          total: inTheWay?.total ?? 0,
          category: inTheWay?.category?.path ?? '',
        })}
        {problem === 'seller-changes' ? (
          <SellersInTheWay sellers={inTheWay?.sellers ?? []} />
        ) : null}
      </RefusalBanner>
    );
  const leave = () => {
    if (!pending) onClose();
  };

  if (checked === null) {
    return (
      <Dialog
        open
        size="form"
        title={t(opened === null ? 'add-title' : 'change-title')}
        onClose={leave}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={onClose}>
              {shared('close')}
            </Button>
            {isOutdated(problem) ? (
              reload
            ) : (
              <Button loading={pending} onClick={() => void check()}>
                {shared('change.check')}
              </Button>
            )}
          </>
        }
      >
        <div ref={form} className="flex flex-col gap-4">
          {refusal}
          {tried && same ? (
            <div ref={sameNote} tabIndex={-1} className="outline-none">
              <Banner tone="attention">{t('same')}</Banner>
            </div>
          ) : null}
          {opened === null ? (
            <SearchSelect
              label={t('category')}
              help={t('category-help')}
              options={options}
              value={
                path === null || categoryId === null ? null : { value: categoryId, label: path }
              }
              placeholder={t('category-choose')}
              alwaysSearch
              required
              labels={{ ...selectLabels, search: t('search'), noResults: t('no-results') }}
              error={tried && categoryId === null ? t('category-required') : undefined}
              onChange={(option) => {
                const id = option?.value ?? null;
                const now = known(id)?.differenceBps ?? null;
                setCategoryId(id);
                setKind(now === null ? '' : kindOf(now));
                setPoints(pointsInput(now));
              }}
            />
          ) : null}
          {path === null ? null : (
            <dl className="m-0 flex flex-col gap-3 wrap-anywhere">
              {opened === null ? null : <Line label={t('category')}>{path}</Line>}
              <Line label={shared('change.now')}>
                {differenceText(own)}
                {chosen === undefined ? null : (
                  <p className="m-0 mt-1 text-sm text-fg-muted">
                    {t('pays-now', { rate: percent(rateWith(page, chosen.effectiveBps)) })}
                  </p>
                )}
              </Line>
            </dl>
          )}
          <Select
            label={t('kind')}
            value={kind}
            placeholder={t('kind-choose')}
            error={tried && kind === '' ? t('kind-required') : undefined}
            options={kinds.map((value) => ({
              value,
              label: t(
                value === 'none' && path !== null && !hasParent(path)
                  ? 'kind-option.none-top'
                  : `kind-option.${value}`,
              ),
            }))}
            onChange={(event) => setKind(event.target.value as DifferenceKind)}
          />
          {takesPoints(kind) ? (
            <TextField
              label={t('points')}
              help={
                difference === undefined || difference === null
                  ? t('points-help')
                  : makes(difference)
              }
              inputMode="decimal"
              autoComplete="off"
              dir="ltr"
              value={points}
              error={
                tried && difference === undefined
                  ? t('points-invalid', { max: maxDifferenceBps / 100 })
                  : undefined
              }
              onChange={(event) => setPoints(event.target.value)}
            />
          ) : null}
          <StartField {...{ start, now, timeZone, tried }} onChange={setStart} />
          <p className="m-0 text-sm text-fg-muted">
            {t('who')} {row?.inUse === false ? null : t('notice')}
          </p>
        </div>
      </Dialog>
    );
  }

  const { preview, startsOn } = checked;
  const { direction, tooEarly, earliestDay, rateBefore, rateAfter, sellers } = preview;
  const days = preview.noticeHours / HOURS_A_DAY;
  const worse = direction === 'worse';
  const back = () => {
    setChecked(null);
    setTries(0);
    setConfirms(0);
    setBacks((n) => n + 1);
    clear();
  };
  return (
    <Dialog
      open
      size="form"
      title={t('review-title')}
      onClose={leave}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={back}>
            {shared('review.back')}
          </Button>
          {isOutdated(problem) ? (
            reload
          ) : tooEarly ? (
            <Button loading={pending} onClick={() => pickEarliest(earliestDay)}>
              {shared('review.use-earliest', { day: dayInWords(earliestDay, locale) })}
            </Button>
          ) : (
            <Button loading={pending} onClick={() => void confirm(checked)}>
              {shared('review.confirm')}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        <div ref={top} tabIndex={-1} className="sr-only">
          {t('review-title')}
        </div>
        {refusal}
        {tooEarly ? (
          <Banner tone="attention">
            {shared(
              days === 0
                ? 'review.early-none'
                : worse
                  ? 'review.early-worse'
                  : 'review.early-better',
              { days, day: dayInWords(earliestDay, locale) },
            )}
          </Banner>
        ) : null}
        <dl className="m-0 flex flex-col gap-3 wrap-anywhere">
          <Line label={t('category')}>{preview.categoryPath}</Line>
          <Line label={shared('change.now')}>{differenceText(preview.before)}</Line>
          <Line label={shared('review.new')}>{differenceText(preview.after)}</Line>
          <Line label={t('pays')}>
            {rateBefore === rateAfter
              ? t('pays-same', { rate: percent(rateAfter) })
              : t('pays-change', { before: percent(rateBefore), after: percent(rateAfter) })}
          </Line>
          {tooEarly ? null : (
            <Line label={shared('col.starts')}>
              {startsOn === null
                ? shared('start.at-once')
                : startInMarket(preview.startsAt, locale, timeZone)}
              <p className="m-0 mt-1 text-sm text-fg-muted">
                {t('who')} {shared('review.final')}
              </p>
            </Line>
          )}
        </dl>
        <p className="m-0 text-sm">
          {row?.inUse === false
            ? t('reaches-none')
            : sellers === null
              ? shared('sales.sellers-unknown')
              : t('sellers', { touched: sellers.touched, all: sellers.all })}
          {preview.categoriesBelow === 0
            ? null
            : ` ${t('below', { count: preview.categoriesBelow })}`}
        </p>
        {tooEarly ? null : (
          <>
            {direction === 'same' || direction === 'neutral' ? null : (
              <Banner tone="info">{t(worse ? 'told-now' : 'told-later')}</Banner>
            )}
            <ReasonField
              value={reason}
              tried={confirms > 0}
              help={shared('review.reason-help')}
              onChange={setReason}
            />
            <p className="m-0 text-sm text-fg-muted">{shared('review.code-note')}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Cancels a change before its start, with a reason and a two-step code given for this one. */
export function CategoryCancelDialog({
  page,
  row,
  next,
  csrfToken,
  onClose,
  onReload,
}: DialogProps & { readonly row: CategoryDifference; readonly next: NextDifference }) {
  const t = useTranslations('commission-settings.categories');
  const shared = useTranslations('commission-settings');
  const errors = useTranslations('commission-settings.error');
  const locale = useLocale();
  const { differenceText } = useDifferenceWords();
  const { send, pending, problem } = useTaxCall(csrfToken, commissionProblemOf);
  const [reason, setReason] = useState('');
  const [tries, setTries] = useState(0);
  const form = useFirstProblem(tries);

  async function confirm() {
    setTries((n) => n + 1);
    if (reasonProblem(reason) !== null) return;
    const done = await send(
      'POST',
      `${CATEGORIES_VERSIONS_PATH}/${encodeURIComponent(next.id)}/cancel`,
      { reason: reason.trim() },
      { actionKey: COMMISSION_CANCEL_ACTION, subject: next.id },
    );
    if (done === null) return;
    onClose();
    toast.success(shared('cancel.done', { name: row.path }));
    await onReload();
  }

  return (
    <Dialog
      open
      size="form"
      title={shared('cancel.title', { name: row.path })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {shared('cancel.keep')}
          </Button>
          {isOutdated(problem) ? (
            <Button onClick={() => void onReload().then((read) => read && onClose())}>
              {shared('reload')}
            </Button>
          ) : (
            <Button variant="destructive-solid" loading={pending} onClick={() => void confirm()}>
              {shared('cancel.confirm')}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {problem === null ? null : (
          <RefusalBanner>{errors(problem, { total: 0, category: '' })}</RefusalBanner>
        )}
        <p className="m-0 wrap-anywhere">
          {t('cancel-body', {
            value: differenceText(next.differenceBps),
            at: startInMarket(next.startsAt, locale, page.timeZone),
            now: differenceText(row.differenceBps),
          })}
        </p>
        {next.sellersTold ? <Banner tone="info">{shared('cancel.told')}</Banner> : null}
        <ReasonField
          value={reason}
          tried={tries > 0}
          help={shared('cancel.reason-help')}
          onChange={setReason}
        />
        <p className="m-0 text-sm text-fg-muted">{shared('review.code-note')}</p>
      </div>
    </Dialog>
  );
}
