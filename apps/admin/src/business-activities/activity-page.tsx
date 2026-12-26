'use client';

import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  LoadError,
  PageHeader,
  SearchSelect,
  type SearchSelectOption,
  SkeletonRows,
  SwitchRow,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { callApi } from '../api/client.ts';
import { FormSaveBar, useEditorLeaveGuard } from '../shared/form-save-bar.tsx';
import { sellersOf } from './activities-list.tsx';
import { ActivityCategoryTree } from './activity-category-tree.tsx';
import {
  bodyOf,
  checkForm,
  emptyForm,
  fieldsOf,
  formOf,
  hasErrors,
  suggestCode,
  type ActivityFormState,
  type FieldErrors,
} from './activity-form.ts';
import { ActivityHistory } from './activity-history.tsx';
import { ActivityRetireDialog, type RetireAction } from './activity-retire-dialog.tsx';
import { ReviewChecklistCard } from './review-checklist-card.tsx';
import { sellerView, unknownLinks } from './activity-tree.ts';
import {
  ACTIVITIES_PATH,
  API_ACTIVITIES,
  CODE_MAX,
  DESCRIPTION_MAX,
  NAME_MAX,
  activityPath,
  type ActivityBranch,
  type ActivityRow,
  type ActivityWrap,
  type BranchTreeBody,
  type ImpactBody,
  type Locales,
  type ReachBody,
} from './types.ts';
import { useActivityCall } from './use-activity-call.ts';
import { languageName, numberFormat } from '../shared/intl.ts';
import { localizedEntry } from '../shared/localized.ts';

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly gone: boolean }
  | {
      readonly state: 'ready';
      readonly branches: readonly ActivityBranch[];
      readonly locales: Locales;
      /** Null for a new activity. */
      readonly activity: ActivityRow | null;
    };

type Reach =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'ready'; readonly body: ReachBody };

const REACH_DELAY_MS = 300;

/** Whether two forms hold the same content (names are compared as typed, ends trimmed). */
function sameForm(a: ActivityFormState, b: ActivityFormState): boolean {
  const names = (form: ActivityFormState) =>
    JSON.stringify(
      form.names
        .map((row) => [row.locale, row.name.trim()])
        .filter(([, name]) => name !== '')
        .sort(),
    );
  return (
    names(a) === names(b) &&
    a.description.trim() === b.description.trim() &&
    a.code.trim() === b.code.trim() &&
    a.active === b.active &&
    JSON.stringify([...a.categoryIds].sort()) === JSON.stringify([...b.categoryIds].sort()) &&
    checklistOf(a) === checklistOf(b)
  );
}

/** The checklist as it would be saved: blank rows dropped, ends trimmed, order kept. */
function checklistOf(form: ActivityFormState): string {
  return JSON.stringify(
    form.checklist.filter((row) => row.text.trim() !== '').map((row) => [row.id, row.text.trim()]),
  );
}

/**
 * The page of one business activity, or of a new one (business activities v2, phase 2): Details
 * (names per language, the fixed code, description, Active), the categories it reaches as a tree,
 * and beside them a live Reach preview, the sellers that carry it and its History. Changes are
 * saved with the save bar. When a change takes categories away, the bar says what it costs and
 * Save asks first; turning Active off saves the rest and then opens the deactivate dialog, which
 * moves the sellers (a replacement for the ones whose main activity it is). The Review checklist card
 * (phase 5) holds what a reviewer ticks when approving a seller, or a seller's first product.
 */
export function ActivityPage({
  activityId,
  canEdit,
  canSeeSellers,
  csrfToken,
}: {
  /** Null for a new activity. */
  readonly activityId: string | null;
  readonly canEdit: boolean;
  /** Holds the key of the Sellers list: the Sellers card lists them. */
  readonly canSeeSellers: boolean;
  readonly csrfToken: string;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('business-activities.page');
  const tf = useTranslations('business-activities.form');
  const tr = useTranslations();
  const removal = useConfirmRemove();
  const router = useRouter();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [form, setForm] = useState<ActivityFormState | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [reach, setReach] = useState<Reach>({ state: 'loading' });
  const [confirming, setConfirming] = useState(false);
  const [retire, setRetire] = useState<RetireAction | null>(null);
  const [stale, setStale] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const [preview, setPreview] = useState(false);
  // How many sellers carry the activity now: Delete is offered only when none does.
  const [impact, setImpact] = useState<ImpactBody['impact'] | null>(null);
  const call = useActivityCall(csrfToken);
  const editing = activityId !== null;
  const readOnly = !canEdit;

  const read = useCallback(async () => {
    setLoad({ state: 'loading' });
    const [tree, one] = await Promise.all([
      callApi<BranchTreeBody>('GET', `${API_ACTIVITIES}/category-tree`),
      activityId === null
        ? Promise.resolve(null)
        : callApi<ActivityWrap>('GET', `${API_ACTIVITIES}/${encodeURIComponent(activityId)}`),
    ]);
    if (
      (!tree.ok && tree.failure.status === 401) ||
      (one !== null && !one.ok && one.failure.status === 401)
    ) {
      window.location.assign('/session-ended');
      return;
    }
    if (!tree.ok || (one !== null && !one.ok)) {
      setLoad({ state: 'failed', gone: one !== null && !one.ok && one.failure.status === 404 });
      return;
    }
    const activity = one === null ? null : one.body.activity;
    setLoad({
      state: 'ready',
      branches: tree.body.branches,
      locales: tree.body.locales,
      activity,
    });
    setForm(
      activity === null
        ? emptyForm(tree.body.locales.default)
        : formOf(activity, tree.body.locales.default),
    );
    setErrors({});
    setStale(false);
  }, [activityId]);

  useEffect(() => {
    void read();
  }, [read]);

  useEffect(() => {
    if (activityId === null || !canEdit) return;
    let current = true;
    void callApi<ImpactBody>(
      'GET',
      `${API_ACTIVITIES}/${encodeURIComponent(activityId)}/impact`,
    ).then((answer) => {
      if (current) setImpact(answer.ok ? answer.body.impact : null);
    });
    return () => {
      current = false;
    };
  }, [activityId, canEdit, historyKey]);

  const ready = load.state === 'ready' ? load : null;
  const saved = useMemo(
    () =>
      ready === null
        ? null
        : ready.activity === null
          ? emptyForm(ready.locales.default)
          : formOf(ready.activity, ready.locales.default),
    [ready],
  );
  const dirty = form !== null && saved !== null && !sameForm(form, saved);

  // The live preview follows the ticked branches, a moment after the last tick.
  const linkKey = form === null ? null : [...form.categoryIds].sort().join(',');
  useEffect(() => {
    if (linkKey === null) return;
    let current = true;
    setReach((previous) => (previous.state === 'ready' ? previous : { state: 'loading' }));
    const timer = window.setTimeout(() => {
      const query = new URLSearchParams();
      if (linkKey !== '') query.set('categoryIds', linkKey);
      if (activityId !== null) query.set('activityId', activityId);
      void callApi<ReachBody>('GET', `${API_ACTIVITIES}/reach?${query.toString()}`).then(
        (answer) => {
          if (!current) return;
          setReach(answer.ok ? { state: 'ready', body: answer.body } : { state: 'failed' });
        },
      );
    }, REACH_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [linkKey, activityId, historyKey]);

  const title =
    ready === null || form === null
      ? t('title-loading')
      : ready.activity === null
        ? t('new-title')
        : (localizedEntry(ready.activity.names, pageLocale)?.text ?? ready.activity.code);
  const leaveGuard = useEditorLeaveGuard(dirty && canEdit, title);

  if (load.state === 'loading' || form === null || ready === null || saved === null) {
    if (load.state === 'failed') {
      return (
        <>
          <PageHeader title={t('title-loading')} />
          <div className="mt-4">
            {load.gone ? (
              <Banner tone="info">
                {t('gone')}{' '}
                <a className="font-medium text-link underline" href={ACTIVITIES_PATH}>
                  {t('back')}
                </a>
              </Banner>
            ) : (
              <LoadError
                message={t('load-error')}
                retryLabel={t('retry')}
                onRetry={() => void read()}
              />
            )}
          </div>
        </>
      );
    }
    return (
      <>
        <PageHeader title={t('title-loading')} />
        <div className="mt-4" aria-busy="true" aria-label={t('loading')}>
          <SkeletonRows rows={6} label={t('loading')} />
        </div>
      </>
    );
  }

  const { locales, branches, activity } = ready;
  const removed = reach.state === 'ready' && editing ? reach.body.removed : null;
  const turningOff = activity !== null && activity.status === 'active' && !form.active;
  const missing = unknownLinks(branches, form.categoryIds);

  const setName = (locale: string, name: string) => {
    setForm((current) =>
      current === null
        ? current
        : {
            ...current,
            names: current.names.map((row) => (row.locale === locale ? { ...row, name } : row)),
          },
    );
    setErrors((current) => {
      const rest = { ...current.names };
      delete rest[locale];
      return { ...current, names: rest };
    });
  };
  const setField = <K extends 'code' | 'description' | 'active'>(
    name: K,
    value: ActivityFormState[K],
  ) => {
    setForm((current) => (current === null ? current : { ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
  };
  const msg = (code: string | undefined): string | undefined =>
    code === undefined ? undefined : tf(`error.${code}`);

  const have = new Set(form.names.map((row) => row.locale));
  const addable: readonly SearchSelectOption[] = locales.supported
    .filter((locale) => !have.has(locale))
    .map((locale) => ({
      value: locale,
      label: languageName(locale, pageLocale),
      description: locale,
    }));

  async function save() {
    if (form === null) return;
    setConfirming(false);
    const found = checkForm(form, locales.default, !editing);
    setErrors(found);
    if (hasErrors(found)) return;
    if (activity === null) {
      const answer = await call.run<ActivityWrap>('POST', API_ACTIVITIES, bodyOf(form, true));
      if (!answer.ok) {
        if (answer.problem !== null) setErrors(fieldsOf(answer.problem.fields, form.checklist));
        return;
      }
      toast.success(
        tr('business-activities.done.created', {
          name:
            localizedEntry(answer.body.activity.names, pageLocale)?.text ??
            answer.body.activity.code,
        }),
      );
      router.replace(activityPath(answer.body.activity.id));
      return;
    }
    // Turning Active off moves sellers: the rest is saved first, then the deactivate dialog runs.
    const body = { ...bodyOf(form, false), ...(turningOff ? { status: 'active' } : {}) };
    const answer = await call.run<ActivityWrap>(
      'PUT',
      `${API_ACTIVITIES}/${encodeURIComponent(activity.id)}`,
      { ...body, version: activity.version },
    );
    if (!answer.ok) {
      if (answer.problem?.reload === true) setStale(true);
      else if (answer.problem !== null) setErrors(fieldsOf(answer.problem.fields, form.checklist));
      return;
    }
    const next = answer.body.activity;
    setLoad({ ...ready!, activity: next });
    setForm(formOf(next, locales.default));
    setHistoryKey((value) => value + 1);
    if (turningOff) setRetire('deactivate');
    else
      toast.success(
        tr('business-activities.done.saved', {
          name: localizedEntry(next.names, pageLocale)?.text ?? next.code,
        }),
      );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    // A change that takes categories from sellers is confirmed with what it costs, also when
    // Active is turned off in the same save.
    if (removed !== null) setConfirming(true);
    else void save();
  }

  const removalNote =
    removed === null
      ? undefined
      : removed.sellerCount === null
        ? t('removal.unknown', {
            categories: removed.categories,
            products: removed.publishedProducts,
          })
        : t('removal.note', {
            categories: removed.categories,
            sellers: removed.sellerCount,
            products: removed.publishedProducts,
          });
  const deleteBlocked =
    activity === null
      ? null
      : activity.status === 'active'
        ? t('delete.active')
        : (impact?.sellerCount ?? 0) > 0
          ? t('delete.used')
          : null;

  return (
    <>
      {removal.dialog}
      <PageHeader
        title={title}
        badges={
          activity === null ? undefined : (
            <Badge tone={activity.status === 'active' ? 'success' : 'neutral'}>
              {tr(`business-activities.status.${activity.status}`)}
            </Badge>
          )
        }
        actions={
          activity === null ? null : (
            <>
              <a
                href={sellersOf(activity.id)}
                className="inline-flex min-h-(--mp-size-control) items-center rounded-md border border-line px-3 text-sm font-medium text-fg hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
              >
                {t('view-sellers')}
              </a>
              {canEdit ? (
                <Button
                  variant="secondary"
                  disabled={deleteBlocked !== null || dirty}
                  title={deleteBlocked ?? undefined}
                  onClick={() => setRetire('delete')}
                >
                  {t('delete.button')}
                </Button>
              ) : null}
            </>
          )
        }
      />
      {leaveGuard}
      <form
        className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]"
        onSubmit={submit}
        noValidate
      >
        <div className="flex min-w-0 flex-col gap-4">
          {canEdit && deleteBlocked !== null && activity?.status === 'inactive' ? (
            <p className="m-0 text-sm text-fg-muted">{deleteBlocked}</p>
          ) : null}
          {stale ? (
            <Banner tone="attention">
              {t('stale')}{' '}
              <Button variant="link" onClick={() => void read()}>
                {t('reload')}
              </Button>
            </Banner>
          ) : null}
          {call.problem === null || call.problem.reload === true ? null : (
            <Banner tone="critical">{tr(call.problem.key)}</Banner>
          )}
          <Card title={t('details')}>
            <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
              <legend className="mb-1 text-sm font-medium text-fg">{tf('names')}</legend>
              {form.names.map((row, index) => (
                <div key={row.locale} className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <TextField
                      name={`name-${row.locale}`}
                      label={
                        index === 0
                          ? tf('name-default', { language: languageName(row.locale, pageLocale) })
                          : languageName(row.locale, pageLocale)
                      }
                      value={row.name}
                      maxLength={NAME_MAX}
                      readOnly={readOnly}
                      error={msg(errors.names?.[row.locale])}
                      autoComplete="off"
                      onChange={(event) => setName(row.locale, event.target.value)}
                    />
                  </div>
                  {index === 0 || readOnly ? null : (
                    <Button
                      variant="secondary"
                      aria-label={tf('remove-language', {
                        language: languageName(row.locale, pageLocale),
                      })}
                      onClick={() =>
                        removal.ask({
                          what: { name: languageName(row.locale, pageLocale) },
                          effect: 'save',
                          onConfirm: () =>
                            setForm((current) =>
                              current === null
                                ? current
                                : {
                                    ...current,
                                    names: current.names.filter(
                                      (other) => other.locale !== row.locale,
                                    ),
                                  },
                            ),
                        })
                      }
                    >
                      {tf('remove')}
                    </Button>
                  )}
                </div>
              ))}
              {addable.length === 0 || readOnly ? null : (
                <SearchSelect
                  label={tf('add-language')}
                  placeholder={tf('add-language-placeholder')}
                  options={addable}
                  value={null}
                  alwaysSearch
                  labels={{
                    search: tf('select.search'),
                    noResults: tf('select.no-results'),
                    loading: tf('select.loading'),
                    retry: tf('select.retry'),
                  }}
                  onChange={(option) => {
                    if (option === null) return;
                    setForm((current) =>
                      current === null
                        ? current
                        : {
                            ...current,
                            names: [...current.names, { locale: option.value, name: '' }],
                          },
                    );
                  }}
                />
              )}
            </fieldset>
            <TextField
              name="code"
              label={tf('code')}
              help={editing ? tf('code-locked') : tf('code-help')}
              value={form.code}
              placeholder={editing ? undefined : suggestCode(form.names[0]?.name ?? '')}
              readOnly={editing || readOnly}
              maxLength={CODE_MAX}
              error={msg(errors.code)}
              autoComplete="off"
              onChange={(event) => setField('code', event.target.value)}
            />
            <TextAreaField
              name="description"
              label={tf('description')}
              optionalLabel={tf('optional')}
              rows={3}
              value={form.description}
              readOnly={readOnly}
              maxLength={DESCRIPTION_MAX}
              error={msg(errors.description)}
              counter={`${form.description.length} / ${DESCRIPTION_MAX}`}
              onChange={(event) => setField('description', event.target.value)}
            />
            {editing ? (
              <SwitchRow
                label={tf('active')}
                help={turningOff ? t('active-off') : tf('active-help')}
                checked={form.active}
                disabled={readOnly}
                changed={form.active !== saved.active}
                onCheckedChange={(checked) => setField('active', checked)}
              />
            ) : null}
          </Card>
          <Card title={t('categories')}>
            {missing.length === 0 ? null : (
              <Banner tone="attention">{t('missing', { count: missing.length })}</Banner>
            )}
            <ActivityCategoryTree
              branches={branches}
              links={form.categoryIds}
              readOnly={readOnly}
              {...(errors.categoryIds === undefined ? {} : { error: msg(errors.categoryIds) })}
              onChange={(links) => {
                setForm((current) =>
                  current === null ? current : { ...current, categoryIds: links },
                );
                setErrors((current) => ({ ...current, categoryIds: undefined }));
              }}
            />
            <div>
              <Button variant="secondary" size="sm" onClick={() => setPreview(true)}>
                {t('preview.button')}
              </Button>
            </div>
          </Card>
          <ReviewChecklistCard
            rows={form.checklist}
            readOnly={readOnly}
            errors={errors.checklist}
            onChange={(rows) => {
              setForm((current) => (current === null ? current : { ...current, checklist: rows }));
              setErrors((current) => ({ ...current, checklist: undefined }));
            }}
          />
          {/* On a phone the preview follows the tree; from lg it sits in the side column. */}
          <div className="lg:hidden">
            <ReachCard reach={reach} />
          </div>
          {canEdit ? (
            <FormSaveBar
              dirty={dirty}
              saving={call.pending}
              saveLabel={
                activity === null
                  ? tf('create')
                  : removed !== null || turningOff
                    ? t('save-confirm')
                    : undefined
              }
              {...(removalNote === undefined ? {} : { note: removalNote })}
              {...(activity === null ? { emptySummary: t('new-summary') } : {})}
              onDiscard={() => {
                setForm(saved);
                setErrors({});
              }}
            />
          ) : null}
          {activity === null ? null : (
            <Card title={t('history-title')}>
              <ActivityHistory activityId={activity.id} version={historyKey} />
            </Card>
          )}
        </div>
        <aside className="flex min-w-0 flex-col gap-4" aria-label={t('side')}>
          <div className="hidden lg:block">
            <ReachCard reach={reach} />
          </div>
          {activity === null ? null : (
            <SellersCard
              activityId={activity.id}
              canSee={canSeeSellers}
              version={historyKey}
              csrfToken={csrfToken}
            />
          )}
        </aside>
      </form>
      {confirming && removed !== null ? (
        <Dialog
          open
          title={t('confirm.title')}
          onClose={() => setConfirming(false)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setConfirming(false)}>
                {t('confirm.cancel')}
              </Button>
              <Button loading={call.pending} onClick={() => void save()}>
                {t('confirm.save')}
              </Button>
            </>
          }
        >
          <p className="m-0">{removalNote}</p>
          <p className="m-0 mt-2 text-sm text-fg-muted">{t('confirm.body')}</p>
        </Dialog>
      ) : null}
      {preview ? (
        <SellerPreview
          branches={branches}
          links={form.categoryIds}
          onClose={() => setPreview(false)}
        />
      ) : null}
      {retire !== null && activity !== null ? (
        <ActivityRetireDialog
          action={retire}
          rows={[
            {
              ...activity,
              sellerCount: impact?.sellerCount ?? null,
              mainSellerCount: impact?.mainSellerCount ?? null,
              productCount: impact?.productCount ?? null,
            },
          ]}
          nameOf={(row) => localizedEntry(row.names, pageLocale)?.text ?? row.code}
          csrfToken={csrfToken}
          onClose={() => {
            setRetire(null);
            // A deactivation that did not happen leaves the activity on.
            setForm(formOf(activity, locales.default));
          }}
          onChanged={(changed) => {
            const action = retire;
            setRetire(null);
            toast.success(tr(`business-activities.done.${action}`, { count: changed }));
            if (action === 'delete') router.push(ACTIVITIES_PATH);
            else {
              setHistoryKey((value) => value + 1);
              void read();
            }
          }}
        />
      ) : null}
    </>
  );
}

/** The live preview: what a seller with these categories reaches. */
function ReachCard({ reach }: { readonly reach: Reach }) {
  const t = useTranslations('business-activities.page.reach');
  const locale = useLocale();
  const number = useMemo(() => numberFormat(locale, {}), [locale]);
  return (
    <Card title={t('title')}>
      {reach.state === 'loading' ? (
        <p className="m-0 text-sm text-fg-muted" aria-live="polite">
          {t('loading')}
        </p>
      ) : reach.state === 'failed' ? (
        <p className="m-0 text-sm text-fg-muted">{t('error')}</p>
      ) : (
        <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm" aria-live="polite">
          {(
            [
              ['departments', reach.body.reach.departments],
              ['categories', reach.body.reach.categories],
              ['product-categories', reach.body.reach.productCategories],
              ['published', reach.body.reach.publishedProducts],
              ['platform', reach.body.reach.platformProducts],
            ] as const
          ).map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-fg-muted">{t(key)}</dt>
              <dd className="m-0 text-end rtl:text-start font-medium text-fg tabular-nums">
                {number.format(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="m-0 text-sm text-fg-muted">{t('help')}</p>
    </Card>
  );
}

interface SellerSample {
  readonly items: readonly {
    readonly sellerId: string;
    readonly storeName: string | null;
    readonly mainActivityId?: string | null;
  }[];
  readonly total: number | null;
}

/** The first sellers that carry the activity, main or extra, and a link to all of them. */
function SellersCard({
  activityId,
  canSee,
  version,
  csrfToken,
}: {
  readonly activityId: string;
  readonly canSee: boolean;
  readonly version: number;
  readonly csrfToken: string;
}) {
  const t = useTranslations('business-activities.page.sellers');
  const [sample, setSample] = useState<SellerSample | 'loading' | 'failed'>('loading');
  useEffect(() => {
    if (!canSee) return;
    let current = true;
    setSample('loading');
    void callApi<SellerSample>(
      'POST',
      'sellers/admin/sellers/list',
      {
        view: 'all',
        activityId,
        sort: 'queue',
        direction: 'desc',
        paging: 'pages',
        page: 1,
        pageSize: 3,
      },
      csrfToken,
    ).then((answer) => {
      if (current) setSample(answer.ok ? answer.body : 'failed');
    });
    return () => {
      current = false;
    };
  }, [activityId, canSee, version, csrfToken]);

  return (
    <Card title={t('title')}>
      {!canSee ? (
        <p className="m-0 text-sm text-fg-muted">{t('no-access')}</p>
      ) : sample === 'loading' ? (
        <p className="m-0 text-sm text-fg-muted">{t('loading')}</p>
      ) : sample === 'failed' ? (
        <p className="m-0 text-sm text-fg-muted">{t('error')}</p>
      ) : sample.items.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">{t('none')}</p>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {sample.items.map((seller) => (
              <li key={seller.sellerId} className="flex items-center justify-between gap-2">
                <a
                  className="min-w-0 truncate text-link underline"
                  href={`/sellers/${encodeURIComponent(seller.sellerId)}`}
                >
                  <bdi>{seller.storeName ?? t('unnamed')}</bdi>
                </a>
                <Badge tone="neutral">
                  {seller.mainActivityId === activityId ? t('main') : t('extra')}
                </Badge>
              </li>
            ))}
          </ul>
          <a className="text-sm font-medium text-link underline" href={sellersOf(activityId)}>
            {sample.total === null ? t('view-all-unknown') : t('view-all', { count: sample.total })}
          </a>
        </>
      )}
    </Card>
  );
}

/** "Preview as seller": the categories the seller's picker offers with these links. */
function SellerPreview({
  branches,
  links,
  onClose,
}: {
  readonly branches: readonly ActivityBranch[];
  readonly links: readonly string[];
  readonly onClose: () => void;
}) {
  const t = useTranslations('business-activities.page.preview');
  const shown = sellerView(branches, links);
  return (
    <Dialog
      open
      title={t('title')}
      onClose={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('close')}
        </Button>
      }
    >
      <p className="m-0 text-sm text-fg-muted">{t('body')}</p>
      {shown.length === 0 ? (
        <p className="m-0 mt-3">{t('empty')}</p>
      ) : (
        <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
          {shown.map(({ department, children }) => (
            <li key={department.id}>
              <span className="font-medium text-fg">
                <bdi>{department.name}</bdi>
              </span>
              {children.length === 0 ? null : (
                <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 ps-4 text-sm text-fg">
                  {children.map((child) => (
                    <li key={child.id}>
                      <bdi>{child.name}</bdi>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
