'use client';

import {
  ActionRow,
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  SearchSelect,
  TextAreaField,
  TextField,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  EXTRA_ADD_MAX,
  EXTRA_END_MAX_DAYS,
  EXTRA_REASON_MAX,
  endsAtOf,
  extraCategoriesPath,
  extraCategoryPath,
  type ExtraCategory,
  type ExtraCategoryList,
  type ExtraCategoryOption,
} from './extra-categories-types.ts';
import { dateFormat, partsText } from '../shared/intl.ts';

const PROBLEMS: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'seller.not-found': 'seller-gone',
  'category-exception.not-found': 'gone',
  'category-exception.limit': 'limit',
  'category-exception.exists': 'exists',
  'access.denied': 'denied',
  'request.csrf': 'csrf',
  'access.unavailable': 'unavailable',
};

function problemOf(failure: ApiFailure): string {
  return (
    PROBLEMS[failure.code] ??
    (failure.status === 0 || failure.status >= 500 ? 'unavailable' : 'unknown')
  );
}

/** Today and the last day an end date may name, as `YYYY-MM-DD` in the browser's zone. */
function dayBounds(): { min: string; max: string } {
  const day = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth(), now.getDate() + EXTRA_END_MAX_DAYS - 1);
  return { min: day(now), max: day(last) };
}

/**
 * "Extra categories" (business activities v2 phase 4, FE-167): level 1 or 2 categories opened for
 * this one seller outside its business activities, each with a reason and an optional end date.
 * The seller may pick categories at or below them as if an activity linked them. Adding and
 * removing save at once and ask a fresh two-step code; the server checks every rule.
 */
export function ExtraCategoriesCard({
  sellerId,
  initial,
  options,
  canEdit,
  csrfToken,
}: {
  readonly sellerId: string;
  readonly initial: ExtraCategoryList;
  /** The categories that may be opened; empty when the tree could not be read. */
  readonly options: readonly ExtraCategoryOption[];
  readonly canEdit: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('sellers.extra-categories');
  const locale = useLocale();
  const instant = useInstant();
  const guarded = useGuardedCall();
  const [list, setList] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<readonly SearchSelectOption[]>([]);
  const [reason, setReason] = useState('');
  const [endDay, setEndDay] = useState('');
  const [errors, setErrors] = useState<{ categories?: string; reason?: string }>({});
  const [dialogProblem, setDialogProblem] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ExtraCategory | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const cancelRemove = useRef<HTMLButtonElement>(null);

  // A category already open (and not ended) is not offered again.
  const open = new Set(list.items.filter((item) => item.live).map((item) => item.categoryId));
  const choices: SearchSelectOption[] = options
    .filter((option) => !open.has(option.id))
    .map((option) => ({ value: option.id, label: option.label }));
  const room = Math.max(0, list.max - list.items.length);
  const bounds = dayBounds();

  // The admin picks a day; the exception ends at the start of the next one, so the day shown is
  // the last day the seller keeps the category, in the browser's zone (as it was picked).
  const lastDayOf = (endsAt: string): string =>
    dateFormat(locale, { dateStyle: 'medium' }).format(new Date(new Date(endsAt).getTime() - 1));

  const nameOf = (item: ExtraCategory): string =>
    item.categoryName === null
      ? t('category-gone')
      : item.parentName === null
        ? item.categoryName
        : partsText([item.parentName, item.categoryName], locale, ' › ');

  async function reload(): Promise<void> {
    const read = await callApi<ExtraCategoryList>('GET', extraCategoriesPath(sellerId));
    if (read.ok) setList(read.body);
  }

  function startAdd() {
    setPicked([]);
    setReason('');
    setEndDay('');
    setErrors({});
    setDialogProblem(null);
    setNotice(null);
    setAdding(true);
  }

  async function add() {
    if (inFlight.current) return;
    const next: { categories?: string; reason?: string } = {};
    if (picked.length === 0) next.categories = t('error.categories-required');
    if (reason.trim() === '') next.reason = t('error.reason-required');
    setErrors(next);
    setDialogProblem(null);
    if (next.categories !== undefined || next.reason !== undefined) return;
    inFlight.current = true;
    setBusy(true);
    const result = await guarded<{ ids: string[] }>(
      'POST',
      extraCategoriesPath(sellerId),
      {
        categoryIds: picked.map((option) => option.value),
        reason: reason.trim(),
        endsAt: endsAtOf(endDay),
      },
      csrfToken,
    );
    inFlight.current = false;
    setBusy(false);
    if (result.ok) {
      setAdding(false);
      setNotice(t('added', { count: result.body.ids.length }));
      await reload();
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setDialogProblem(problemOf(result.failure));
  }

  async function remove() {
    if (removing === null || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const result = await guarded<{ removed: true }>(
      'DELETE',
      extraCategoryPath(sellerId, removing.id),
      undefined,
      csrfToken,
    );
    inFlight.current = false;
    setBusy(false);
    if (isStepUpCancelled(result)) return;
    const name = nameOf(removing);
    setRemoving(null);
    if (result.ok) {
      setNotice(t('removed', { name }));
      setProblem(null);
      await reload();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(problemOf(result.failure));
    // Already removed by someone else: show the list as it is now.
    if (result.failure.code === 'category-exception.not-found') await reload();
  }

  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        <p className="max-w-prose text-sm text-fg-muted">{t('intro')}</p>
        <div role="status">
          {notice === null ? null : <p className="m-0 font-medium">{notice}</p>}
        </div>
        {problem === null ? null : (
          <div role="alert">
            <Banner tone="critical">{t(`error.${problem}`, { max: list.max })}</Banner>
          </div>
        )}
        {list.items.length === 0 ? (
          <p className="m-0 text-fg-muted">{t('none')}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
            {list.items.map((item) => (
              <li
                key={item.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>
                      <bdi>{nameOf(item)}</bdi>
                    </strong>
                    {item.live ? null : <Badge tone="neutral">{t('ended')}</Badge>}
                  </div>
                  <p className="m-0 break-words text-sm">
                    <bdi>{item.reason}</bdi>
                  </p>
                  <p className="m-0 text-sm text-fg-muted">
                    {item.endsAt === null
                      ? t('no-end')
                      : t(item.live ? 'ends' : 'ended-at', {
                          when: lastDayOf(item.endsAt),
                        })}
                    {' · '}
                    {t('added-by', {
                      when: instant(item.addedAt),
                      who:
                        item.addedBy === null
                          ? t('someone')
                          : item.addedBy.kind === 'platform'
                            ? t('platform')
                            : (item.addedBy.displayName ?? t('someone')),
                    })}
                  </p>
                </div>
                {canEdit ? (
                  <div className="shrink-0">
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setNotice(null);
                        setProblem(null);
                        setRemoving(item);
                      }}
                    >
                      {t('remove')}
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="m-0 text-sm text-fg-muted">
          {t('count', { count: list.items.length, max: list.max })}
        </p>
        {canEdit ? (
          <ActionRow>
            <Button
              variant="secondary"
              disabled={room === 0 || choices.length === 0}
              onClick={startAdd}
            >
              {t('add')}
            </Button>
          </ActionRow>
        ) : null}
        {canEdit && room === 0 ? (
          <p className="m-0 text-sm text-fg-muted">{t('full', { max: list.max })}</p>
        ) : null}
        {canEdit && room > 0 && options.length === 0 ? (
          <p className="m-0 text-sm text-fg-muted">{t('tree-unavailable')}</p>
        ) : null}
      </div>
      <Dialog
        open={adding}
        title={t('dialog.title')}
        size="form"
        onClose={() => {
          if (!busy) setAdding(false);
        }}
        actions={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setAdding(false)}>
              {t('dialog.cancel')}
            </Button>
            <Button loading={busy} disabled={busy} onClick={() => void add()}>
              {t('dialog.save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="m-0 text-sm text-fg-muted">{t('dialog.intro')}</p>
          {dialogProblem === null ? null : (
            <div role="alert">
              <Banner tone="critical">{t(`error.${dialogProblem}`, { max: list.max })}</Banner>
            </div>
          )}
          <SearchSelect
            multiple
            label={t('dialog.categories')}
            help={t('dialog.categories-help', { max: Math.min(EXTRA_ADD_MAX, room) })}
            options={choices}
            value={picked}
            onChange={setPicked}
            max={Math.min(EXTRA_ADD_MAX, room)}
            alwaysSearch
            required
            error={errors.categories}
          />
          <TextAreaField
            name="reason"
            label={t('dialog.reason')}
            help={t('dialog.reason-help', { max: EXTRA_REASON_MAX })}
            maxLength={EXTRA_REASON_MAX}
            rows={3}
            value={reason}
            error={errors.reason}
            onChange={(event) => setReason(event.target.value.replace(/[\r\n]+/g, ' '))}
          />
          <TextField
            name="ends"
            type="date"
            label={t('dialog.ends')}
            help={t('dialog.ends-help')}
            optionalLabel={t('dialog.optional')}
            min={bounds.min}
            max={bounds.max}
            value={endDay}
            onChange={(event) => setEndDay(event.target.value)}
          />
        </div>
      </Dialog>
      <Dialog
        open={removing !== null}
        title={t('remove-dialog.title')}
        initialFocus={cancelRemove}
        onClose={() => {
          if (!busy) setRemoving(null);
        }}
        actions={
          <>
            <Button
              ref={cancelRemove}
              variant="secondary"
              disabled={busy}
              onClick={() => setRemoving(null)}
            >
              {t('remove-dialog.cancel')}
            </Button>
            <Button
              variant="destructive-solid"
              loading={busy}
              disabled={busy}
              onClick={() => void remove()}
            >
              {t('remove-dialog.confirm')}
            </Button>
          </>
        }
      >
        <p className="m-0">
          {t('remove-dialog.body', { name: removing === null ? '' : nameOf(removing) })}
        </p>
      </Dialog>
    </Card>
  );
}
