'use client';

import { Banner, Button, Dialog, LoadError, RadioGroup, TextAreaField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useTaxCategoryOptions } from '../shared/tax-category-options.ts';
import { CategoryProblemBanner } from './category-problem.tsx';
import { CategoryTaxHistory } from './category-tax-history.tsx';
import {
  PARENT,
  SELLER_CHOOSES,
  choiceOf,
  codeOf,
  radioOf,
  savedRadio,
  willDiffer,
} from './category-tax-model.ts';
import { useCloseGuard } from './close-guard.tsx';
import { REASON_MAX, checkReason, reasonOf } from './restructure-model.ts';
import {
  API_CATEGORIES,
  TAX_STEP_UP_ACTION,
  type DetailBody,
  type TaxDraftBody,
  type TaxRuleBody,
} from './types.ts';
import { useCategoryCall } from './use-category-call.ts';

type Load = 'loading' | 'ready' | 'failed';

/** An answer that is not the shape of the API's is treated as a failed read, never rendered. */
const isTaxRule = (body: unknown): body is TaxRuleBody => {
  const view = body as TaxRuleBody;
  return (
    typeof body === 'object' &&
    body !== null &&
    Array.isArray(view.offered) &&
    Array.isArray(view.products) &&
    typeof view.own === 'object' &&
    view.own !== null &&
    typeof view.effective === 'object' &&
    view.effective !== null
  );
};

/**
 * "Tax for products in this category" (tax section PR 1.3; ADR-0073 decision 8): what a new product
 * here starts with. A category follows its parent until it has its own choice. The page shows how
 * many published products carry another tax; none of them changes. Saving asks for a reason and a
 * two-step code: the choice is stored as a draft first, and the code covers that draft only.
 */
export function CategoryTaxRuleSection({
  category,
  treeVersion,
  canManage,
  csrfToken,
  onDirty,
  onSaved,
  categoryName,
}: {
  readonly category: DetailBody['category'];
  /** The tree version the page holds; a newer one than the row read makes the row read again. */
  readonly treeVersion: number;
  /** `catalog.category-tax.manage`. */
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly onDirty?: (dirty: boolean) => void;
  /** The change raised the tree version: the page reads the category and the tree again. */
  readonly onSaved?: () => void;
  readonly categoryName?: (id: string) => string | undefined;
}) {
  const t = useTranslations('categories.tax');
  const [load, setLoad] = useState<Load>('loading');
  const [view, setView] = useState<TaxRuleBody | null>(null);
  /** The radio the admin picked; null while it is what is saved. */
  const [picked, setPicked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState(false);
  /** The typed reason outlives the dialog when the row is read again after a refusal. */
  const [reason, setReason] = useState('');
  /** Raised after Save and Discard, whose buttons go away: focus moves to the choice. */
  const [settled, setSettled] = useState(0);
  const section = useRef<HTMLElement>(null);
  const seen = useRef<number | null>(null);
  const path = `${API_CATEGORIES}/${category.id}/tax-rule`;
  const editable = canManage && (category.status === 'active' || category.status === 'hidden');
  const options = useTaxCategoryOptions(view?.offered ?? []);

  const read = useCallback(async () => {
    const answer = await callApi<TaxRuleBody>('GET', path);
    if (answer.ok && isTaxRule(answer.body)) {
      seen.current = answer.body.treeVersion;
      setView(answer.body);
      setLoad('ready');
      return;
    }
    if (!answer.ok && answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setLoad('failed');
  }, [path]);

  // Another write of the page (Hide, a move) raises the tree version; a draft must name the new one.
  useEffect(() => {
    if (seen.current === null || treeVersion > seen.current) void read();
  }, [read, treeVersion]);

  useEffect(() => {
    if (settled === 0) return;
    const at = section.current;
    (
      at?.querySelector<HTMLElement>('input[type="radio"]:checked') ??
      at?.querySelector<HTMLElement>('h3')
    )?.focus();
  }, [settled]);

  const saved = view === null ? '' : savedRadio(view);
  const chosen = picked ?? saved;
  const dirty = view !== null && chosen !== saved;
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty?.(false), [onDirty]);

  const labelOf = (code: string | null): string =>
    code === null
      ? t('seller-chooses')
      : (options.find((option) => option.value === code)?.label ?? code);

  const nameOfSource = (id: string | null): string =>
    (id === null ? undefined : categoryName?.(id)) ?? t('parent-fallback');

  /** What is in force, for who cannot change it: a disabled group is hard to read. */
  const inForce = (): string => {
    const { sourceCategoryId, taxCategoryCode } = view!.effective;
    const value = labelOf(taxCategoryCode);
    return sourceCategoryId === null || sourceCategoryId === category.id
      ? t('now', { value })
      : t('now-from', { value, name: nameOfSource(sourceCategoryId) });
  };

  const parentHelp = (): string => {
    const from = view?.parent ?? null;
    if (from === null) return '';
    const name = nameOfSource(from.sourceCategoryId ?? category.parentId);
    return from.sourceCategoryId === null
      ? t('parent-not-set', { name })
      : t('parent-value', { name, value: labelOf(from.taxCategoryCode) });
  };

  const differ = view === null ? 0 : willDiffer(view, chosen);
  return (
    <section ref={section} aria-labelledby="category-tax-title" className="flex flex-col gap-3">
      <h3 id="category-tax-title" tabIndex={-1} className="m-0 text-base font-semibold">
        {t('title')}
      </h3>
      <p className="m-0 text-sm text-fg-muted">{t('help')}</p>
      {load === 'loading' ? (
        <p role="status" className="m-0 text-sm text-fg-muted">
          {t('loading')}
        </p>
      ) : null}
      {load === 'failed' ? (
        <LoadError
          message={t('load-error')}
          retryLabel={t('retry')}
          onRetry={() => {
            setLoad('loading');
            void read();
          }}
          className="p-0"
        />
      ) : null}
      {view === null ? null : (
        <>
          {saved === '' ? <Banner tone="info">{t('not-set')}</Banner> : null}
          {editable || saved === '' ? null : <p className="m-0">{inForce()}</p>}
          <RadioGroup
            legend={t('legend')}
            name="category-tax"
            value={chosen}
            disabled={!editable}
            onChange={(value) => {
              setNote(false);
              setPicked(value === saved ? null : value);
            }}
            options={[
              ...(view.parent === null
                ? []
                : [{ value: PARENT, label: t('use-parent'), help: parentHelp() }]),
              ...options.map((option) => ({
                value: radioOf(option.value),
                label: option.label,
                help: t('starts-as', { value: option.label }),
              })),
              { value: SELLER_CHOOSES, label: t('seller-chooses'), help: t('seller-chooses-help') },
            ]}
            note={
              <span role="status">
                {t('products-keep')}{' '}
                {differ === 0 ? null : t(dirty ? 'will-differ' : 'differs', { n: differ })}
              </span>
            }
          />
          {view.followers === 0 ? null : (
            <p className="m-0 text-sm text-fg-muted">{t('followers', { n: view.followers })}</p>
          )}
          {editable && dirty ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setPicked(null);
                  setReason('');
                  setSettled((n) => n + 1);
                }}
              >
                {t('discard')}
              </Button>
              <Button onClick={() => setSaving(true)}>{t('save')}</Button>
            </div>
          ) : null}
          {canManage ? null : <p className="m-0 text-sm text-fg-muted">{t('read-only')}</p>}
          {note ? <Banner tone="success">{t('note-saved')}</Banner> : null}
          <div className="mt-2">
            <CategoryTaxHistory
              key={view.own.version}
              path={path}
              version={view.own.version}
              labelOf={labelOf}
            />
          </div>
        </>
      )}
      {saving && view !== null ? (
        <SaveTaxRuleDialog
          path={path}
          view={view}
          radio={chosen}
          name={categoryName?.(category.id)}
          labelOf={labelOf}
          differ={differ}
          reason={reason}
          onReason={setReason}
          csrfToken={csrfToken}
          onClose={() => {
            setSaving(false);
            setReason('');
          }}
          onReload={() => {
            setSaving(false);
            void read();
          }}
          onSaved={(body) => {
            if (isTaxRule(body)) {
              seen.current = body.treeVersion;
              setView(body);
            } else {
              void read();
            }
            setPicked(null);
            setReason('');
            setSaving(false);
            setNote(true);
            setSettled((n) => n + 1);
            onSaved?.();
          }}
        />
      ) : null}
    </section>
  );
}

/** What the change does, its reason, then the two-step code for the stored draft. */
function SaveTaxRuleDialog({
  path,
  view,
  radio,
  name,
  labelOf,
  differ,
  reason,
  onReason,
  csrfToken,
  onClose,
  onReload,
  onSaved,
}: {
  readonly path: string;
  readonly view: TaxRuleBody;
  readonly radio: string;
  readonly name: string | undefined;
  readonly labelOf: (code: string | null) => string;
  readonly differ: number;
  readonly reason: string;
  readonly onReason: (reason: string) => void;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => void;
  readonly onSaved: (body: unknown) => void;
}) {
  const t = useTranslations('categories.tax');
  const call = useCategoryCall(csrfToken, true);
  const [touched, setTouched] = useState(false);
  const guard = useCloseGuard(reasonOf(reason) !== '', onClose);
  const state = checkReason(reason);
  const from = view.effective.taxCategoryCode;
  const to = codeOf(view, radio);
  const changes = from !== to;
  /** No code means that the seller must choose: that is a rule for the seller, not a tax. */
  const effect = (): string => {
    if (to === null) {
      return from === null
        ? t('effect-same-seller')
        : t('effect-to-seller', { from: labelOf(from) });
    }
    if (from === null) return t('effect-from-seller', { to: labelOf(to) });
    return changes
      ? t('effect-change', { from: labelOf(from), to: labelOf(to) })
      : t('effect-same', { to: labelOf(to) });
  };

  async function save() {
    setTouched(true);
    if (state !== 'ok') return;
    const draft = await call.run<TaxDraftBody>('POST', `${path}/drafts`, {
      treeVersion: view.treeVersion,
      ...choiceOf(radio),
      reason: reasonOf(reason),
    });
    if (!draft.ok) return;
    const { draftId, subject } = draft.body;
    const answer = await call.run<TaxRuleBody>(
      'POST',
      path,
      { draftId },
      { proofFor: { actionKey: TAX_STEP_UP_ACTION, subject } },
    );
    if (answer.ok) onSaved(answer.body);
  }

  return (
    <>
      <Dialog
        open
        title={name === undefined ? t('confirm-title-unnamed') : t('confirm-title', { name })}
        onClose={guard.requestClose}
        actions={
          <>
            <Button variant="secondary" disabled={call.pending} onClick={guard.requestClose}>
              {t('cancel')}
            </Button>
            {call.problem?.reload === true ? (
              <Button onClick={onReload}>{t('reload')}</Button>
            ) : (
              <Button loading={call.pending} onClick={() => void save()}>
                {t('confirm')}
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <CategoryProblemBanner problem={call.problem} />
          <ul className="m-0 flex list-disc flex-col gap-1 ps-5" data-testid="tax-effect">
            <li>{effect()}</li>
            {view.followers === 0 || !changes ? null : (
              <li>{t('effect-followers', { n: view.followers })}</li>
            )}
            <li>
              {t('products-keep')} {differ === 0 ? null : t('will-differ', { n: differ })}
            </li>
          </ul>
          <TextAreaField
            label={t('reason')}
            help={t('reason-help')}
            counter={t('reason-counter', { n: reasonOf(reason).length, max: REASON_MAX })}
            error={
              state === 'long'
                ? t('reason-long')
                : touched && state === 'short'
                  ? t('reason-short')
                  : undefined
            }
            rows={4}
            value={reason}
            required
            autoComplete="off"
            onChange={(event) => onReason(event.target.value)}
            onBlur={() => setTouched(true)}
          />
          <p className="m-0 text-sm text-fg-muted">{t('code-note')}</p>
        </div>
      </Dialog>
      {guard.dialog}
    </>
  );
}
