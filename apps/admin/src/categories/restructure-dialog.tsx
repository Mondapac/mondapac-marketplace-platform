'use client';

import { Banner, Button, Dialog, SkeletonRows, TextAreaField, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useApprovalAction, useSentForApproval, useSentForReview } from '../shared/review-note.tsx';
import { restructureBlockerOf } from './category-errors.ts';
import { CategoryProblemBanner } from './category-problem.tsx';
import { CommissionEffect } from './commission-effect.tsx';
import { useCloseGuard } from './close-guard.tsx';
import {
  TOP,
  checkReason,
  filterTargets,
  pathNames,
  reasonOf,
  targetReasons,
  targetRows,
  type RestructureKind,
  type TargetReason,
} from './restructure-model.ts';
import { useTaxValueLabel } from '../shared/tax-category-options.ts';
import { directionOf, nameOf } from './tree-model.ts';
import { useCategoryCall } from './use-category-call.ts';
import {
  API_CATEGORIES,
  TAX_STEP_UP_ACTION,
  type CategoryRow,
  type DetailBody,
  type ImpactBody,
  type TaxDraftBody,
  type TaxEffect,
  type WriteWrap,
} from './types.ts';
import { listText, partsText } from '../shared/intl.ts';

type ImpactState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly body: ImpactBody };

/** What the change reaches; read again whenever the target changes (the last answer wins). */
function useImpact(categoryId: string, action: RestructureKind, target: string | null) {
  const [reads, setReads] = useState(0);
  const [state, setState] = useState<ImpactState>({ kind: 'loading' });
  const latest = useRef(0);
  useEffect(() => {
    const ticket = ++latest.current;
    setState({ kind: 'loading' });
    const query = new URLSearchParams({ action });
    if (target !== null) query.set('targetId', target);
    void callApi<ImpactBody>(
      'GET',
      `${API_CATEGORIES}/${categoryId}/impact?${query.toString()}`,
    ).then((result) => {
      if (ticket !== latest.current) return;
      if (result.ok) setState({ kind: 'ready', body: result.body });
      else if (result.failure.status === 401) window.location.assign('/session-ended');
      else setState({ kind: 'failed' });
    });
  }, [categoryId, action, target, reads]);
  return { impact: state, readAgain: () => setReads((n) => n + 1) };
}

function WhatWillChange({ state }: { readonly state: ImpactState }) {
  const pageLocale = useLocale();
  const t = useTranslations('categories.restructure');
  if (state.kind === 'loading') return <SkeletonRows label={t('impact-loading')} rows={2} />;
  if (state.kind === 'failed') return <Banner tone="attention">{t('impact-error')}</Banner>;
  const { body } = state;
  // "at least N" when the API stopped counting at its time bound; never "at least 0".
  const worded = (text: string, n: number) =>
    body.complete || n === 0 ? text : t('at-least', { text });
  const parts = [
    worded(t('products', { n: body.products }), body.products),
    worded(t('offers', { n: body.offers }), body.offers),
    worded(t('tagged', { n: body.offersWithActiveTag }), body.offersWithActiveTag),
    worded(t('subcategories', { n: body.descendants }), body.descendants),
  ];
  return (
    <div className="flex flex-col gap-1" data-testid="restructure-impact">
      <p className="m-0">{listText(parts, pageLocale)}</p>
      {(body.blockers ?? []).map((blocker) => {
        const words = restructureBlockerOf(blocker, pageLocale);
        return (
          <Banner key={blocker.code} tone="critical">
            {t(words.key.replace('categories.restructure.', ''), words.values)}
          </Banner>
        );
      })}
      {body.featureSetChanges === undefined ? null : (
        <p className="m-0">
          {worded(t('feature-sets', { n: body.featureSetChanges }), body.featureSetChanges)}
        </p>
      )}
    </div>
  );
}

/** The words of a merge that changes inherited tax; a move has its own, as it can go on. */
const MERGE_TAX_PROBLEM = 'categories.restructure.error.category_tax-changes';

/** How many of the changed categories are named; the rest are counted. */
const TAX_ROWS = 5;

/** What a move changes of inherited tax: products keep theirs, new products start with another. */
function TaxWillChange({
  effect,
  allowed,
  nameOfId,
}: {
  readonly effect: TaxEffect;
  readonly allowed: boolean;
  readonly nameOfId: (id: string) => string | undefined;
}) {
  const t = useTranslations('categories.restructure.tax');
  const label = useTaxValueLabel(t('seller-chooses'));
  const shown = effect.changes.slice(0, TAX_ROWS);
  const rest = effect.categoriesChanged - shown.length;
  return (
    <Banner tone={allowed ? 'attention' : 'critical'}>
      <div className="flex flex-col gap-2" data-testid="restructure-tax">
        <p className="m-0 font-medium">{t('title', { n: effect.categoriesChanged })}</p>
        <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
          {shown.map((change) => (
            <li key={change.categoryId} className="break-words">
              {t('change', {
                name: nameOfId(change.categoryId) ?? t('unnamed'),
                from: label(change.from),
                to: label(change.to),
              })}
            </li>
          ))}
          {rest > 0 ? <li>{t('more', { n: rest })}</li> : null}
        </ul>
        <p className="m-0">
          {t('products-keep')}{' '}
          {effect.productsDiffer === 0 ? null : t('will-differ', { n: effect.productsDiffer })}
        </p>
        <p className="m-0">{allowed ? t('needs-code') : t('not-allowed')}</p>
      </div>
    </Banner>
  );
}

/** The target as a list of radio choices in tree order, indented by level. No drag. */
export function TargetPicker({
  legend,
  rows,
  locale,
  value,
  withTop,
  disabled,
  reasons,
  onChange,
}: {
  readonly legend: string;
  readonly rows: readonly CategoryRow[];
  readonly locale: string;
  readonly value: string | null;
  readonly withTop: boolean;
  readonly disabled: boolean;
  /** Targets that are listed but cannot be chosen, by id (or `TOP`), with the reason in words. */
  readonly reasons?: ReadonlyMap<string, string>;
  readonly onChange: (value: string) => void;
}) {
  const t = useTranslations('categories.restructure');
  const group = useId();
  const [typed, setTyped] = useState('');
  // The chosen target stays in the list while a search hides it, so the choice is never invisible.
  const shown = useMemo(() => {
    const found = filterTargets(rows, typed, locale);
    if (value === null || value === TOP || found.some((row) => row.id === value)) return found;
    const chosen = rows.find((row) => row.id === value);
    return chosen === undefined
      ? found
      : rows.filter((row) => row === chosen || found.includes(row));
  }, [rows, typed, locale, value]);
  const choices: {
    id: string;
    label: string;
    depth: number;
    dir: 'ltr' | 'rtl' | 'auto';
    hidden: boolean;
  }[] = shown.map((row) => ({
    id: row.id,
    label: nameOf(row, locale),
    depth: row.depth,
    dir: row.names.some((entry) => entry.locale === locale) ? directionOf(locale) : 'auto',
    hidden: row.status === 'hidden',
  }));
  const showTop = withTop && typed.trim() === '';
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="mb-1 text-sm font-medium text-fg">{legend}</legend>
      <TextField
        name="target-search"
        type="search"
        label={t('search')}
        value={typed}
        autoComplete="off"
        onChange={(event) => setTyped(event.target.value)}
      />
      <div className="max-h-64 overflow-y-auto rounded-md border border-line">
        {showTop ? (
          <label
            className={`flex min-h-11 items-center gap-3 border-b border-line px-3 ${
              reasons?.has(TOP) === true ? 'cursor-not-allowed' : 'cursor-pointer'
            }`}
          >
            <input
              type="radio"
              name={group}
              value={TOP}
              checked={value === TOP}
              disabled={disabled || reasons?.has(TOP) === true}
              aria-describedby={reasons?.has(TOP) === true ? `${group}-${TOP}` : undefined}
              className="size-5 shrink-0 accent-accent"
              onChange={() => onChange(TOP)}
            />
            <span className="flex min-w-0 flex-col">
              <span className={reasons?.has(TOP) === true ? 'text-fg-muted' : undefined}>
                {t('top')}
              </span>
              {reasons?.has(TOP) === true ? (
                <span id={`${group}-${TOP}`} className="text-sm text-fg">
                  {reasons.get(TOP)}
                </span>
              ) : null}
            </span>
          </label>
        ) : null}
        {choices.map((choice) => {
          const why = reasons?.get(choice.id);
          return (
            <label
              key={choice.id}
              className={`flex min-h-11 items-center gap-3 border-b border-line py-1 pe-3 last:border-b-0 ${
                why === undefined ? 'cursor-pointer' : 'cursor-not-allowed'
              }`}
              style={{ paddingInlineStart: `${choice.depth * 1.25 + 0.75}rem` }}
            >
              <input
                type="radio"
                name={group}
                value={choice.id}
                checked={value === choice.id}
                disabled={disabled || why !== undefined}
                aria-describedby={why === undefined ? undefined : `${group}-${choice.id}`}
                className="size-5 shrink-0 accent-accent"
                onChange={() => onChange(choice.id)}
              />
              <span className="flex min-w-0 flex-col">
                <span
                  dir={choice.dir}
                  className={`min-w-0 break-words ${why === undefined ? '' : 'text-fg-muted'}`}
                >
                  {choice.label}
                </span>
                {why === undefined ? null : (
                  <span id={`${group}-${choice.id}`} className="text-sm text-fg">
                    {why}
                  </span>
                )}
              </span>
              {choice.hidden ? (
                <span className="shrink-0 text-sm text-fg-muted">{t('status-hidden')}</span>
              ) : null}
            </label>
          );
        })}
        {choices.length === 0 && !showTop ? (
          <p className="m-0 px-3 py-3 text-fg-muted">{t('no-match')}</p>
        ) : null}
      </div>
    </fieldset>
  );
}

/**
 * Move, Merge or Archive: pick the target (move and merge), see what will change, give a reason of
 * 10 to 500 characters, then one write. The tree version is the one the details were read with.
 */
export function RestructureDialog({
  kind,
  body,
  name,
  rows,
  locale,
  maxDepth,
  canManageTax = false,
  csrfToken,
  onClose,
  onDone,
  onReload,
}: {
  readonly kind: RestructureKind;
  readonly body: DetailBody;
  readonly name: string;
  /** Every category of the tree, in tree order. */
  readonly rows: readonly CategoryRow[];
  /** The language the names are shown in. */
  readonly locale: string;
  /** The Market's deepest level, to switch off a target that is too deep; absent: the API decides. */
  readonly maxDepth?: number | undefined;
  /** `catalog.category-tax.manage`: a move that changes inherited tax needs it. */
  readonly canManageTax?: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /**
   * The write went through; the owner closes the dialog and reads the tree again. `open` names the
   * category the completion message links to: the moved one, or the one it was merged into.
   */
  readonly onDone: (open: { readonly id: string; readonly name: string } | null) => void;
  readonly onReload: () => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('categories.restructure');
  const call = useCategoryCall(csrfToken, true);
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const candidates = useMemo(() => targetRows(rows, body.category.id), [rows, body.category.id]);
  const picks = kind !== 'archive';
  const { impact, readAgain } = useImpact(body.category.id, kind, picks ? target : null);
  const state = checkReason(reason);
  // A server-only rule that already says no is shown before the reason is written.
  const tax =
    kind === 'move' && impact.kind === 'ready' && (impact.body.tax?.categoriesChanged ?? 0) > 0
      ? impact.body.tax
      : undefined;
  // A move may change inherited tax: it waits for the count, so the effect is never missed.
  const counting = kind === 'move' && target !== null && impact.kind === 'loading';
  const taxForbidden = tax !== undefined && !canManageTax;
  const refused = impact.kind === 'ready' && (impact.body.blockers ?? []).length > 0;
  const blocked = counting || taxForbidden || refused;
  const ready = state === 'ok' && (!picks || target !== null) && !blocked;
  const source = rows.find((row) => row.id === body.category.id);
  const reasonWords = useMemo(() => {
    const out = new Map<string, string>();
    if (source === undefined || kind === 'archive') return out;
    const words = (why: TargetReason): string =>
      why.code === 'current-parent'
        ? t('reason-current-parent')
        : why.code === 'too-deep'
          ? t('reason-too-deep', { max: why.max })
          : t('reason-products-upper');
    for (const [id, why] of targetReasons(rows, source, kind, maxDepth)) out.set(id, words(why));
    return out;
  }, [rows, source, kind, maxDepth, t]);
  const targetName =
    target === null || target === TOP
      ? null
      : (() => {
          const row = rows.find((entry) => entry.id === target);
          return row === undefined ? null : nameOf(row, locale);
        })();
  const guard = useCloseGuard(reasonOf(reason) !== '', onClose);
  const note = !ready
    ? picks && target === null
      ? t('need-target')
      : counting
        ? t('need-impact')
        : taxForbidden
          ? t('need-tax-permission')
          : refused
            ? t('need-other')
            : t('need-reason')
    : undefined;
  const noteId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  // Where the Market reviews area catalogue, a merge or archive waits for another admin's approval
  // (the reason is the reviewer's note) and a move is reviewed after.
  const approval = kind !== 'move' && body.review?.reviewed === true;
  const sentForApproval = useSentForApproval();
  const sentForReview = useSentForReview();
  const actionLabel = useApprovalAction();

  async function submit() {
    if (!ready) return;
    const reasonText = reasonOf(reason);
    const payload =
      kind === 'move'
        ? {
            treeVersion: body.treeVersion,
            parentId: target === TOP ? null : target,
            reason: reasonText,
          }
        : kind === 'merge'
          ? { treeVersion: body.treeVersion, targetId: target, reason: reasonText }
          : { treeVersion: body.treeVersion, reason: reasonText };
    const path = `${API_CATEGORIES}/${body.category.id}/${kind}`;
    let answer;
    if (tax === undefined) {
      answer = await call.run<WriteWrap>('POST', path, payload);
    } else {
      // The move is stored first; the two-step code then covers this move only.
      const draft = await call.run<TaxDraftBody>(
        'POST',
        `${API_CATEGORIES}/${body.category.id}/move/tax-draft`,
        { treeVersion: body.treeVersion, parentId: target === TOP ? null : target },
      );
      if (!draft.ok) return;
      const { draftId, subject } = draft.body;
      answer = await call.run<WriteWrap>(
        'POST',
        path,
        { ...payload, taxDraftId: draftId },
        { proofFor: { actionKey: TAX_STEP_UP_ACTION, subject } },
      );
    }
    if (!answer.ok) {
      // The tax rules changed since the count: the dialog shows the effect as it is now.
      if (answer.problem?.key === MERGE_TAX_PROBLEM && kind === 'move') readAgain();
      return;
    }
    // Sent for approval: nothing changed yet, so the category stays as it is.
    if (sentForApproval(answer.body)) {
      onClose();
      return;
    }
    sentForReview(answer.body);
    if (kind === 'move') onDone({ id: body.category.id, name });
    else if (kind === 'merge' && target !== null && targetName !== null)
      onDone({ id: target, name: targetName });
    else onDone(null);
  }

  const problem =
    kind === 'move' && call.problem?.key === MERGE_TAX_PROBLEM
      ? taxForbidden
        ? null // the effect below says why this role can't go on
        : { ...call.problem, key: 'categories.restructure.error.move-tax-changes' }
      : call.problem;
  const reasonError =
    state === 'long'
      ? t('reason-long')
      : touched && state === 'short'
        ? t('reason-short')
        : undefined;
  const merging = kind === 'merge' && targetName !== null;
  const before = pathNames(rows, body.category.id, locale);
  const after =
    kind === 'move' && target !== null
      ? [...(target === TOP ? [] : pathNames(rows, target, locale)), name]
      : null;
  return (
    <>
      <Dialog
        open
        title={
          merging
            ? t('title.merge-into', { name, target: targetName })
            : t(`title.${kind}`, { name })
        }
        onClose={guard.requestClose}
        {...(kind === 'archive' ? { initialFocus: cancel } : {})}
        {...(note === undefined ? {} : { actionsNote: <span id={noteId}>{note}</span> })}
        actions={
          <>
            <Button
              ref={cancel}
              variant="secondary"
              disabled={call.pending}
              onClick={guard.requestClose}
            >
              {t('cancel')}
            </Button>
            {problem?.reload === true ? (
              <Button onClick={onReload}>{t('reload')}</Button>
            ) : (
              <Button
                variant={kind === 'archive' && !approval ? 'destructive-solid' : 'primary'}
                loading={call.pending}
                disabled={!ready && !counting}
                // The count may start under the focused button: it stays reachable.
                softDisabled={counting}
                aria-describedby={note === undefined ? undefined : noteId}
                onClick={() => void submit()}
              >
                {actionLabel(
                  merging
                    ? t('action.merge-into', { name, target: targetName })
                    : tax !== undefined && canManageTax
                      ? t('action.move-code')
                      : t(`action.${kind}`),
                  approval,
                )}
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <CategoryProblemBanner problem={problem} />
          <p className="m-0">
            {approval ? t(`approval-intro.${kind}`, { name }) : t(`intro.${kind}`, { name })}
          </p>
          {/* Nothing is archived yet while it waits for approval, so no terminal warning then. */}
          {kind === 'archive' && !approval ? (
            <Banner tone="attention">{t('terminal')}</Banner>
          ) : null}
          {approval ? <Banner tone="info">{t('approval-note')}</Banner> : null}
          {picks ? (
            <TargetPicker
              legend={t(kind === 'move' ? 'target-move' : 'target-merge')}
              rows={candidates}
              locale={locale}
              value={target}
              withTop={kind === 'move'}
              disabled={call.pending}
              reasons={reasonWords}
              onChange={(value) => {
                // A refusal belongs to the earlier choice.
                call.clear();
                setTarget(value);
              }}
            />
          ) : null}
          {after === null ? null : (
            <dl className="m-0 flex flex-col gap-2" data-testid="restructure-path">
              <div className="flex flex-col gap-0.5">
                <dt className="text-sm text-fg-muted">{t('path-before')}</dt>
                <dd className="m-0 break-words">{partsText(before, pageLocale, ' › ')}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-sm text-fg-muted">{t('path-after')}</dt>
                <dd className="m-0 break-words">{partsText(after, pageLocale, ' › ')}</dd>
              </div>
            </dl>
          )}
          <section aria-labelledby={`${noteId}-impact`} className="flex flex-col gap-2">
            <h3 id={`${noteId}-impact`} className="m-0 text-base font-semibold">
              {t('impact-title')}
            </h3>
            <WhatWillChange state={impact} />
            {picks &&
            target !== null &&
            !(impact.kind === 'ready' && impact.body.complete && impact.body.products === 0) ? (
              <CommissionEffect
                from={body.category.id}
                to={target === TOP ? null : target}
                keepsOwn={kind === 'move'}
              />
            ) : null}
            {tax === undefined ? null : (
              <TaxWillChange
                effect={tax}
                allowed={canManageTax}
                nameOfId={(changed) => {
                  const found = rows.find((entry) => entry.id === changed);
                  return found === undefined ? undefined : nameOf(found, locale);
                }}
              />
            )}
          </section>
          <TextAreaField
            label={t('reason')}
            help={t('reason-help')}
            counter={t('reason-counter', { n: reasonOf(reason).length })}
            error={reasonError}
            rows={4}
            value={reason}
            required
            autoComplete="off"
            onChange={(event) => setReason(event.target.value)}
            onBlur={() => setTouched(true)}
          />
        </div>
      </Dialog>
      {guard.dialog}
    </>
  );
}
