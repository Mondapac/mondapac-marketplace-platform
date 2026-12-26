'use client';

import {
  Badge,
  Banner,
  Button,
  DetailSkeleton,
  EmptyState,
  IconButton,
  LoadError,
  Menu,
  SaveBar,
  Select,
  SwitchRow,
  useUnsavedChangesGuard,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { callApi } from '../api/client.ts';
import { loadActiveAttributes } from '../attributes/load-active-attributes.ts';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import {
  API_FEATURE_SETS,
  type AttributePage,
  type FeatureSetList,
  type Localized,
} from '../attributes/types.ts';
import { localizedEntry } from '../shared/localized.ts';
import { isolate, ltr } from '@mondapac/ui/format';

/** What the category links API answers (catalog, attributes A3: category-attribute-links). */
export interface LinksBody {
  /** Whether a save is reviewed here (Admin Inbox > System requests): the editor then asks for a note. */
  readonly review?: { readonly reviewed: boolean; readonly risk: string };
  readonly own: {
    readonly featureSetId: string | null;
    readonly filters: readonly string[];
    readonly version: number;
  } | null;
  readonly effective: {
    readonly featureSet: {
      readonly id: string;
      readonly code: string;
      readonly fromCategoryId: string;
      readonly inherited: boolean;
    } | null;
    readonly filters: readonly {
      readonly code: string;
      readonly inherited: boolean;
      readonly names: Localized | null;
      readonly dataType: string | null;
    }[];
  };
}

/** The data types a page filter can use (design decision ت۸). */
export const FILTERABLE = ['select', 'multi-select', 'integer', 'decimal', 'boolean'] as const;

/** The message key of a refused save. */
export function linksErrorKey(code: string, status: number): string {
  if (code === 'category-links.stale') return 'stale';
  if (code === 'category.not-active') return 'not-active';
  if (code === 'category-links.too-many-filters') return 'too-many-filters';
  if (code.startsWith('category-links.feature-set')) return 'feature-set';
  if (code.startsWith('category-links.filter')) return 'filter';
  if (code === 'validation.failed') return 'invalid';
  return status === 0 || status >= 500 ? 'unavailable' : 'unknown';
}

/** The name for a reader of `locale`, else the code. */
export function nameOf(names: Localized | null | undefined, code: string, locale: string): string {
  if (!names) return code;
  return localizedEntry(names, locale)?.text ?? code;
}

/** Moves a list entry one place; unchanged when it falls outside. */
export function shifted<T>(list: readonly T[], index: number, by: -1 | 1): readonly T[] {
  const target = index + by;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item as T);
  return next;
}

type Load = 'loading' | 'ready' | 'failed' | 'gone';

/**
 * The "Attribute links" tab of a category (attributes A4, screens 03 and 04): the feature set the
 * category uses (its own, or its parent's) and the attributes that filter its page.
 */
export function AttributeLinksTab({
  categoryId,
  canEdit,
  csrfToken,
  direct = false,
  onDirty,
  categoryName,
}: {
  readonly categoryId: string;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  /**
   * The category's own page: the editor is the tab itself (no Edit or Cancel button), and the
   * page, not the editor, asks before unsaved links are left (`onDirty` tells it).
   */
  readonly direct?: boolean;
  readonly onDirty?: (dirty: boolean) => void;
  /** The name of a category by id, to say where an inherited set or filter comes from. */
  readonly categoryName?: (id: string) => string | undefined;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('categories.links');
  const tl = useTranslations('load');
  const [load, setLoad] = useState<Load>('loading');
  const [body, setBody] = useState<LinksBody | null>(null);
  const [editing, setEditing] = useState(false);

  const fetchLinks = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoad('loading');
      const result = await callApi<LinksBody>(
        'GET',
        `catalog/admin/categories/${categoryId}/attribute-links`,
      );
      if (result.ok) {
        setBody(result.body);
        setLoad('ready');
        return;
      }
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setLoad(result.failure.status === 404 ? 'gone' : 'failed');
    },
    [categoryId],
  );

  useEffect(() => {
    void fetchLinks();
  }, [fetchLinks]);

  if (load === 'loading') {
    return <DetailSkeleton label={t('loading')} slowLabel={tl('slow')} rows={4} title={false} />;
  }
  if (load === 'gone') return <p className="text-fg-muted">{t('gone')}</p>;
  if (load === 'failed' || body === null) {
    return (
      <LoadError
        className="flex flex-col items-start gap-3"
        message={t('load-error')}
        retryLabel={tl('retry')}
        onRetry={() => void fetchLinks()}
      />
    );
  }
  if (editing || (direct && canEdit)) {
    return (
      <LinksEditor
        // A new version (after a save) starts the editor from what is saved.
        key={body.own?.version ?? 0}
        categoryId={categoryId}
        body={body}
        csrfToken={csrfToken}
        direct={direct}
        {...(onDirty === undefined ? {} : { onDirty })}
        {...(categoryName === undefined ? {} : { categoryName })}
        onCancel={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          void fetchLinks(direct);
        }}
      />
    );
  }
  const set = body.effective.featureSet;
  const fromName = set === null || !set.inherited ? undefined : categoryName?.(set.fromCategoryId);
  return (
    <div className="flex flex-col gap-5">
      <section aria-label={t('feature-set')} className="flex flex-col gap-2">
        <h3 className="font-semibold text-fg">{t('feature-set')}</h3>
        {set === null ? (
          <EmptyState size="compact" icon="columns" title={t('no-feature-set')} />
        ) : (
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium wrap-anywhere text-fg">
              <bdi>{set.code}</bdi>
            </span>
            <Badge tone="neutral">{set.inherited ? t('inherited') : t('own')}</Badge>
            {fromName === undefined ? null : (
              <span className="text-sm text-fg-muted">{t('from', { name: fromName })}</span>
            )}
          </p>
        )}
      </section>
      <section aria-label={t('filters')} className="flex flex-col gap-2">
        <h3 className="font-semibold text-fg">{t('filters')}</h3>
        {body.effective.filters.length === 0 ? (
          <p className="text-fg-muted">{t('no-filters')}</p>
        ) : (
          <ol className="divide-y divide-line rounded-md border border-line">
            {body.effective.filters.map((filter, index) => (
              <li key={filter.code} className="flex flex-wrap items-center gap-2 px-4 py-3">
                <span className="text-fg-muted">{index + 1}.</span>
                <span className="font-medium wrap-anywhere text-fg">
                  <bdi>{nameOf(filter.names, filter.code, pageLocale)}</bdi>
                </span>
                <span className="text-sm text-fg-muted">
                  <bdi>{filter.code}</bdi>
                </span>
                {filter.inherited ? <Badge tone="neutral">{t('inherited')}</Badge> : null}
              </li>
            ))}
          </ol>
        )}
        <p className="text-sm text-fg-muted">{t('noindex')}</p>
      </section>
      {canEdit && !direct ? (
        <div>
          <Button onClick={() => setEditing(true)}>{t('edit')}</Button>
        </div>
      ) : null}
    </div>
  );
}

function LinksEditor({
  categoryId,
  body,
  csrfToken,
  direct,
  onDirty,
  categoryName,
  onCancel,
  onSaved,
}: {
  readonly categoryId: string;
  readonly body: LinksBody;
  readonly csrfToken: string;
  readonly direct: boolean;
  readonly onDirty?: (dirty: boolean) => void;
  readonly categoryName?: (id: string) => string | undefined;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('categories.links');
  const tr = useTranslations();
  const removal = useConfirmRemove();
  const [own, setOwn] = useState(body.own?.featureSetId != null);
  const [featureSetId, setFeatureSetId] = useState(body.own?.featureSetId ?? '');
  const [inheritFilters, setInheritFilters] = useState((body.own?.filters.length ?? 0) === 0);
  const [filters, setFilters] = useState<readonly string[]>(body.own?.filters ?? []);
  const [pick, setPick] = useState('');
  const [sets, setSets] = useState<FeatureSetList['items']>([]);
  const [attributes, setAttributes] = useState<AttributePage['items']>([]);
  const [listFailed, setListFailed] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();
  // The note is asked only where the view says a save is reviewed (area catalogue).
  const reviewed = body.review?.reviewed === true;
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    void callApi<FeatureSetList>('GET', API_FEATURE_SETS).then((r) => {
      if (live && r.ok) setSets(r.body.items.filter((row) => row.status === 'active'));
    });
    void loadActiveAttributes().then((result) => {
      if (!live) return;
      if (result.ok) {
        setAttributes(result.items);
      } else setListFailed(true);
    });
    return () => {
      live = false;
    };
  }, []);

  const byCode = new Map(attributes.map((item) => [item.code, item]));
  const addable = attributes.filter(
    (item) =>
      (FILTERABLE as readonly string[]).includes(item.dataType) && !filters.includes(item.code),
  );
  const sent = inheritFilters ? [] : filters;
  const tightens = (own ? featureSetId : '') !== (body.own?.featureSetId ?? '');
  const savedFilters = body.own?.filters ?? [];
  const filtersChanged =
    sent.length !== savedFilters.length || sent.some((code, i) => code !== savedFilters[i]);
  // The feature set and the filters are the two things this editor changes.
  const count = Number(tightens) + Number(filtersChanged);
  const errorCount =
    Number(failure === 'need-feature-set' && own && featureSetId === '') +
    Number(noteError === 'required' && trimmedNote(note) === null);
  // Leaving with links that are not saved asks first (the dialog the settings pages use).
  const guard = useUnsavedChangesGuard(
    count > 0 && !direct,
    {
      title: tr('settings.leave.title'),
      message: (info) => tr('settings.leave.message', { count: info.count, page: info.page }),
      stay: tr('settings.leave.stay'),
      leave: tr('settings.leave.leave'),
    },
    { count, page: t('editor') },
  );

  // On the category's own page the page asks before links that are not saved are left.
  useEffect(() => {
    onDirty?.(count > 0);
  }, [count, onDirty]);
  useEffect(() => () => onDirty?.(false), [onDirty]);

  function discard() {
    setOwn(body.own?.featureSetId != null);
    setFeatureSetId(body.own?.featureSetId ?? '');
    setInheritFilters((body.own?.filters.length ?? 0) === 0);
    setFilters(body.own?.filters ?? []);
    setPick('');
    setNote('');
    setNoteError(null);
    setFailure(null);
  }

  async function save() {
    if (busy.current) return;
    if (own && featureSetId === '') {
      setFailure('need-feature-set');
      return;
    }
    const sentNote = reviewed ? trimmedNote(note) : null;
    if (reviewed && sentNote === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    busy.current = true;
    setPending(true);
    setFailure(null);
    const result = await callApi<unknown>(
      'PUT',
      `catalog/admin/categories/${categoryId}/attribute-links`,
      {
        ...(body.own === null ? {} : { version: body.own.version }),
        featureSetId: own ? featureSetId : null,
        filters: sent,
        ...(sentNote === null ? {} : { note: sentNote }),
      },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      sentForReview(result.body);
      onSaved();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    // The note has its own field: its refusal is shown there, not as the page's message.
    if (isNoteFailure(result.failure)) {
      setNoteError('rejected');
      return;
    }
    setFailure(linksErrorKey(result.failure.code, result.failure.status));
  }

  return (
    <section aria-label={t('editor')}>
      {removal.dialog}
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {failure === null ? null : <Banner tone="critical">{t(`error.${failure}`)}</Banner>}
        {listFailed ? <Banner tone="critical">{t('error.attributes-unavailable')}</Banner> : null}
        <fieldset className="flex flex-col gap-2">
          <legend className="font-semibold text-fg">{t('feature-set')}</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="fs-mode" checked={!own} onChange={() => setOwn(false)} />
            {t('inherit')}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="fs-mode" checked={own} onChange={() => setOwn(true)} />
            {t('use-own')}
          </label>
          {!own && body.effective.featureSet !== null && body.effective.featureSet.inherited ? (
            <p className="m-0 text-sm text-fg-muted">
              {categoryName?.(body.effective.featureSet.fromCategoryId) === undefined
                ? t('uses', { code: body.effective.featureSet.code })
                : t('uses-from', {
                    code: body.effective.featureSet.code,
                    name: categoryName(body.effective.featureSet.fromCategoryId) ?? '',
                  })}
            </p>
          ) : null}
          {own ? (
            <Select
              label={t('feature-set-select')}
              placeholder={t('choose')}
              value={featureSetId}
              onChange={(event) => setFeatureSetId(event.target.value)}
              options={sets.map((row) => ({ value: row.id, label: row.code }))}
            />
          ) : null}
        </fieldset>
        {tightens ? (
          <Banner tone="info" title={t('impact.title')}>
            {t('impact.body')}
          </Banner>
        ) : null}
        <section aria-label={t('filters')} className="flex flex-col gap-2">
          <h3 className="font-semibold text-fg">{t('filters')}</h3>
          <SwitchRow
            label={t('inherit-filters')}
            checked={inheritFilters}
            changed={inheritFilters !== ((body.own?.filters.length ?? 0) === 0)}
            onCheckedChange={(checked) => setInheritFilters(checked)}
          />
          {inheritFilters ? null : (
            <>
              <ol className="divide-y divide-line rounded-md border border-line">
                {filters.map((code, index) => (
                  <li key={code} className="flex flex-wrap items-center gap-2 px-4 py-2">
                    <span className="text-fg-muted">{index + 1}.</span>
                    <span className="min-w-0 flex-1 truncate font-medium text-fg">
                      <span
                        title={`${isolate(nameOf(byCode.get(code)?.names, code, pageLocale), pageLocale)} (${ltr(code, pageLocale)})`}
                      >
                        <bdi>{nameOf(byCode.get(code)?.names, code, pageLocale)}</bdi> (
                        <bdi>{code}</bdi>)
                      </span>
                    </span>
                    <span className="flex items-center gap-1">
                      <IconButton
                        icon="chevron-up"
                        label={t('up', { filter: code })}
                        aria-disabled={index === 0 || undefined}
                        className={index === 0 ? 'opacity-40' : ''}
                        {...(index === 0 ? { title: t('already-first') } : {})}
                        onClick={() => {
                          if (index > 0) setFilters(shifted(filters, index, -1));
                        }}
                      />
                      <IconButton
                        icon="chevron-down"
                        label={t('down', { filter: code })}
                        aria-disabled={index === filters.length - 1 || undefined}
                        className={index === filters.length - 1 ? 'opacity-40' : ''}
                        {...(index === filters.length - 1 ? { title: t('already-last') } : {})}
                        onClick={() => {
                          if (index < filters.length - 1) setFilters(shifted(filters, index, 1));
                        }}
                      />
                      <Menu
                        label={t('row-actions', { filter: code })}
                        items={[
                          {
                            id: 'remove',
                            label: t('remove-filter'),
                            tone: 'critical',
                            onSelect: () =>
                              removal.ask({
                                what: {
                                  name: nameOf(byCode.get(code)?.names, code, pageLocale),
                                },
                                effect: 'save',
                                onConfirm: () =>
                                  setFilters(filters.filter((entry) => entry !== code)),
                              }),
                          },
                        ]}
                      />
                    </span>
                  </li>
                ))}
              </ol>
              <div className="flex flex-wrap items-end gap-2">
                <Select
                  label={t('add-filter')}
                  placeholder={t('choose')}
                  value={pick}
                  onChange={(event) => setPick(event.target.value)}
                  options={addable.map((item) => ({
                    value: item.code,
                    label: `${isolate(nameOf(item.names, item.code, pageLocale), pageLocale)} (${ltr(item.code, pageLocale)})`,
                  }))}
                />
                <Button
                  variant="secondary"
                  disabled={pick === ''}
                  onClick={() => {
                    setFilters([...filters, pick]);
                    setPick('');
                  }}
                >
                  {t('add')}
                </Button>
              </div>
            </>
          )}
          <p className="text-sm text-fg-muted">{t('noindex')}</p>
        </section>
        {reviewed ? (
          <ReviewNoteField
            value={note}
            onChange={(next) => {
              setNote(next);
              setNoteError(null);
            }}
            error={noteError ?? undefined}
            disabled={pending}
          />
        ) : null}
        {direct ? null : (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={pending} onClick={onCancel}>
              {t('cancel')}
            </Button>
          </div>
        )}
        <SaveBar
          count={count}
          summary={tr('settings.bar.summary', { count })}
          errorCount={errorCount}
          errorsSummary={tr('settings.bar.errors', { count: errorCount })}
          saving={pending}
          labels={{
            region: tr('settings.bar.region'),
            discard: tr('settings.bar.discard'),
            save: tr('settings.bar.save'),
            saving: tr('settings.bar.saving'),
          }}
          onDiscard={discard}
        />
      </form>
      {guard.dialog}
    </section>
  );
}
