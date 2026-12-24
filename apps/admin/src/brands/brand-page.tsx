'use client';

import { BackLink, Badge, Banner, Button, PageHeader, Tabs, tabIdOf, toast } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { FormSaveBar, useEditorLeaveGuard } from '../shared/form-save-bar.tsx';
import { BrandArchiveDialog } from './brand-archive-dialog.tsx';
import { BrandConfirmDialog, type ConfirmKind } from './brand-confirm-dialog.tsx';
import { BrandHistory } from './brand-history.tsx';
import { BrandMergeDialog } from './brand-merge-dialog.tsx';
import { BrandRestoreDialog } from './brand-restore-dialog.tsx';
import { BrandUndoDialog } from './brand-undo-dialog.tsx';
import { uploadProblemOf, type BrandProblem } from './brand-errors.ts';
import { BrandDetailsTab } from './brand-page-details.tsx';
import { BrandHeaderActions } from './brand-page-header.tsx';
import { BrandLogoTab } from './brand-page-logo.tsx';
import { BrandSeoTab } from './brand-page-seo.tsx';
import { BrandSpellingsTab } from './brand-page-spellings.tsx';
import { BrandSummary, READY_ID } from './brand-page-summary.tsx';
import {
  dirtyTabs,
  errorCounts,
  firstErrorTab,
  hrefWithTab,
  readyItems,
  tabOfParam,
  tabsOf,
  type BrandTab,
} from './brand-page-tabs.ts';
import { BrandTranslationsTab } from './brand-page-translations.tsx';
import {
  EMPTY_FORM,
  addAlias,
  bodyOf,
  checkForm,
  fieldsOf,
  formOf,
  sameAliases,
  sameContent,
  type BrandFormState,
  type FieldErrors,
  type FieldName,
} from './brand-form.ts';
import {
  API_BRANDS,
  API_BRAND_IMAGES,
  API_UNLINKED,
  BRANDS_PATH,
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  brandPath,
  previewUrl,
  type AliasesAnswer,
  type BrandDetail,
  type BrandMerge,
  type BrandPicture,
  type BrandSlot,
  type BrandStatus,
  type BrandWrap,
  type UnlinkedLinkAnswer,
} from './types.ts';
import { useBrandCall } from './use-brand-call.ts';
import { useBrandMerges } from './use-brand-merges.ts';

const STATUS_TONE: Record<BrandStatus, 'success' | 'attention' | 'neutral'> = {
  active: 'success',
  draft: 'attention',
  archived: 'neutral',
};

/** The picture's base64 without the data-URL prefix, or null when the file cannot be read. */
function base64Of(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const comma = text.indexOf(',');
      resolve(comma < 0 ? null : text.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

type PageDialog =
  | { readonly kind: 'confirm'; readonly action: ConfirmKind }
  | { readonly kind: 'merge' | 'archive' | 'restore' }
  | { readonly kind: 'undo'; readonly merge: BrandMerge };

/** The one panel of the page's tab row. */
const PANEL_ID = 'brand-page';

/**
 * One brand's page (brands v2 phase 2, rebuilt in brands upgrade 1.1), or a new brand on
 * /catalog/brands/new. A one-row header (small logo, name, status and the buttons), then six tabs,
 * each one job: Details, Logo & header, Translations (the short description, the source text),
 * Search (SEO), Spellings and History (an existing brand only). The tab is in the address
 * (`?tab=translations`), so a direct link and the browser's Back work; a tab with unsaved changes
 * gets a dot and one with mistakes a red count. Beside the tabs (under them on a phone) the Brand
 * summary: a preview of the brand's card on the site, products and sellers, status and dates, and
 * «Ready for the site». One Save bar saves every tab: the content first (create or edit, with the
 * version seen), then the other spellings by their own route; a mistake opens the first tab that
 * has one and focuses the field. Moving between tabs loses nothing; Discard takes every tab back.
 * A picture is uploaded when chosen and takes effect only when the page is saved. Without
 * `catalog.brand.edit`, or for an archived brand, every tab is read-only and there is no Save bar;
 * an archived brand offers Restore…, or Undo merge… for 30 days when it was merged (upgrade 2.5).
 */
export function BrandPage({
  brand,
  canEdit,
  csrfToken,
  zone,
  storefrontOrigin,
  fromName = null,
  initialTab = null,
}: {
  /** The brand as read on the server; null on /new. */
  readonly brand: BrandDetail | null;
  /**
   * On /new from the Unlinked names page (phase 3, «Create brand…»): the typed name fills the name,
   * and after the brand is created that name is linked to it (aliases and products).
   */
  readonly fromName?: { readonly name: string; readonly nameKey: string } | null;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly zone: string;
  readonly storefrontOrigin: string | null;
  /** The `?tab=` of the address the page was opened with. */
  readonly initialTab?: string | null;
}) {
  const t = useTranslations('brands.page');
  const tf = useTranslations('brands.form');
  const tb = useTranslations('brands');
  const tr = useTranslations();
  const router = useRouter();
  // A new brand whose content is saved but whose spellings were refused: it stays on this page,
  // and the next save edits it (never creates it twice).
  const [createdId, setCreatedId] = useState<string | null>(null);
  const creating = brand === null && createdId === null;
  const editable = canEdit && brand?.status !== 'archived';
  const slugEditable = editable && (brand === null ? createdId === null : brand.status === 'draft');
  const isNew = brand === null;
  const tabs = useMemo(() => tabsOf(isNew), [isNew]);
  const [tab, setTab] = useState<BrandTab>(() => tabOfParam(initialTab, tabs));
  // What is saved: the page is mounted again (a new key) when the server's brand changes, so this
  // moves only when a save is part done (the content saved, the spellings refused).
  const [baseline, setBaseline] = useState<BrandFormState>(() =>
    brand === null ? EMPTY_FORM : formOf(brand),
  );
  const [version, setVersion] = useState(brand?.version ?? 0);
  const [form, setForm] = useState<BrandFormState>(() =>
    brand === null && fromName !== null ? { ...baseline, name: fromName.name } : baseline,
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<BrandProblem | null>(null);
  const [uploading, setUploading] = useState<BrandSlot | null>(null);
  const [dialog, setDialog] = useState<PageDialog | null>(null);
  // The spelling typed on the Spellings tab and not added yet: Save adds it (or says why not).
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | null>(null);
  // The server refused the spellings: the Spellings tab is marked until they change.
  const [spellingsRefused, setSpellingsRefused] = useState(false);
  // Asks the panel to focus a field (a CSS selector inside the tab on show) once the tab is on
  // show; `scroll` brings the tab row into view first (from the side column, low on a phone).
  const [focusAsk, setFocusAsk] = useState<{
    readonly selector: string;
    readonly scroll: boolean;
    readonly n: number;
  } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const call = useBrandCall(csrfToken);

  const reloadKey = brand === null ? '' : `${brand.version}:${brand.updatedAt}`;
  const merges = useBrandMerges(brand?.id ?? null, reloadKey);
  const mergeItems = merges.state.kind === 'ready' ? merges.state.items : [];
  // The merge that archived this brand, while it can be undone.
  const ownMerge =
    brand === null || brand.mergedIntoId === null
      ? undefined
      : mergeItems.find((merge) => merge.role === 'source' && merge.canUndo);

  const contentDirty = !sameContent(form, baseline);
  const aliasesDirty = !sameAliases(form.aliases, baseline.aliases);
  const typedDirty = editable && typed.trim() !== '';
  const dirty = contentDirty || aliasesDirty || typedDirty;
  const busy = call.pending || uploading !== null;
  const leaveGuard = useEditorLeaveGuard(dirty && editable, t('page-name'));
  const changed = new Set(dirtyTabs(form, baseline));
  if (typedDirty) changed.add('spellings');
  const mistakes = errorCounts(errors);
  const spellingMistakes = (typedError === null ? 0 : 1) + (spellingsRefused ? 1 : 0);
  if (spellingMistakes > 0) mistakes.spellings = (mistakes.spellings ?? 0) + spellingMistakes;

  // The browser's Back and Forward move between the tabs that were opened.
  useEffect(() => {
    const onPop = () =>
      setTab(tabOfParam(new URL(window.location.href).searchParams.get('tab'), tabs));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [tabs]);

  useEffect(() => {
    if (focusAsk === null) return;
    const shown = panel.current;
    if (shown === null) return;
    const tabButton = document.getElementById(shown.getAttribute('aria-labelledby') ?? '');
    const field = shown.querySelector<HTMLElement>(
      `:scope > div:not([hidden]) ${focusAsk.selector}`,
    );
    if (!focusAsk.scroll) {
      field?.focus();
      return;
    }
    // jsdom has no scrollIntoView.
    if (typeof tabButton?.scrollIntoView === 'function')
      tabButton.scrollIntoView({ block: 'start' });
    (field ?? tabButton)?.focus({ preventScroll: true });
  }, [focusAsk]);

  const choose = (next: BrandTab) => {
    if (next === tab) return;
    setTab(next);
    const href = hrefWithTab(window.location.href, next);
    window.history.pushState(window.history.state, '', href);
  };
  const focusIn = (selector: string, scroll: boolean) =>
    setFocusAsk((current) => ({ selector, scroll, n: (current?.n ?? 0) + 1 }));
  // From the side column: the tab opens, the page goes to the tab row and the field gets the focus.
  const open = (next: BrandTab, field?: string) => {
    choose(next);
    focusIn(field ?? '[aria-invalid="true"]', true);
  };
  const showErrors = (found: FieldErrors) => {
    setErrors(found);
    const first = firstErrorTab(found, tabs);
    if (first === null) return;
    choose(first);
    focusIn('[aria-invalid="true"]', false);
  };

  const set = <K extends keyof BrandFormState>(name: K, value: BrandFormState[K]) => {
    setForm((current) => ({ ...current, [name]: value }));
    if (name === 'aliases') setSpellingsRefused(false);
    else setErrors((current) => ({ ...current, [name]: undefined }));
  };
  const errorOf = (name: FieldName): string | undefined => {
    const code = errors[name];
    if (code === undefined) return undefined;
    return name === 'logo' || name === 'header' ? t(`picture.error.${code}`) : tf(`error.${code}`);
  };

  async function pick(slot: BrandSlot, files: FileList | null) {
    const file = files?.[0] ?? null;
    if (file === null) return;
    const refuse = (key: string) => setErrors((current) => ({ ...current, [slot]: key }));
    setErrors((current) => ({ ...current, [slot]: undefined }));
    if (!IMAGE_TYPES.includes(file.type)) return refuse('type');
    if (file.size > MAX_IMAGE_BYTES[slot]) return refuse('too-large');
    setUploading(slot);
    const image = await base64Of(file);
    if (image === null) {
      setUploading(null);
      return refuse('unreadable');
    }
    const answer = await callApi<{ readonly slot: BrandSlot; readonly picture: BrandPicture }>(
      'POST',
      API_BRAND_IMAGES,
      { slot, image },
      csrfToken,
    );
    setUploading(null);
    if (answer.ok) {
      const { imageId, width, height } = answer.body.picture;
      set(slot, { imageId, width, height });
      return;
    }
    if (answer.failure.status === 401) window.location.assign('/session-ended');
    else refuse(uploadProblemOf(answer.failure));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editable || busy) return;
    const found = checkForm(form, slugEditable);
    setProblem(null);
    showErrors(found);
    if (Object.keys(found).length > 0) return;
    // A spelling typed and not added is added now, or the save stops and says why.
    let aliases = form.aliases;
    if (typed.trim() !== '') {
      const next = addAlias(form.aliases, typed, form.name);
      if (!next.ok) {
        setTypedError(next.error);
        choose('spellings');
        focusIn('input[name="alias"]', false);
        return;
      }
      aliases = next.list;
      set('aliases', aliases);
      setTyped('');
      setTypedError(null);
    }
    const aliasesChanged = !sameAliases(aliases, baseline.aliases);
    let id = brand?.id ?? createdId;
    let seen = version;
    if (id === null || contentDirty) {
      const body = bodyOf(form, slugEditable);
      const answer =
        id === null
          ? await call.run<BrandWrap>('POST', API_BRANDS, body)
          : await call.run<BrandWrap>('PUT', `${API_BRANDS}/${id}`, { ...body, version });
      if (!answer.ok) {
        if (answer.problem !== null) {
          setProblem(answer.problem);
          showErrors(fieldsOf(answer.problem.fields, answer.problem.blockedFields));
        }
        return;
      }
      id = answer.body.brand.id;
      if (brand === null) setCreatedId(id);
      seen = answer.body.brand.version;
      setVersion(seen);
      setBaseline((current) => ({ ...form, aliases: current.aliases }));
    }
    if (id === null) return;
    let linked: AliasesAnswer | null = null;
    if (aliasesChanged) {
      const answer = await call.run<AliasesAnswer>('PUT', `${API_BRANDS}/${id}/aliases`, {
        version: seen,
        aliases,
      });
      if (!answer.ok) {
        // The problem and the typed spellings stay; a new brand is saved already (see above).
        if (answer.problem !== null) {
          setProblem(answer.problem);
          setSpellingsRefused(true);
          choose('spellings');
        }
        return;
      }
      linked = answer.body;
    }
    toast.success(
      creating
        ? tb('done.created', { name: form.name.trim() })
        : tb('done.saved', { name: form.name.trim() }),
    );
    if (linked !== null && linked.productsLinked > 0) {
      toast.success(
        t(linked.moreToLink ? 'aliases.linked-more' : 'aliases.linked', {
          count: linked.productsLinked,
        }),
      );
    }
    if (brand === null && fromName !== null) await linkTypedName(id, fromName.nameKey);
    if (brand === null) router.replace(`${brandPath(id)}${tab === 'details' ? '' : `?tab=${tab}`}`);
    else router.refresh();
  }

  // After «Create brand…»: the typed name's spellings become aliases and its products get the brand.
  async function linkTypedName(id: string, nameKey: string) {
    const answer = await callApi<UnlinkedLinkAnswer>(
      'POST',
      `${API_UNLINKED}/link`,
      { nameKey, brandId: id },
      csrfToken,
    );
    if (answer.ok) {
      toast.success(tb('unlinked.linked-after-create', { count: answer.body.productsLinked }));
    } else if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
    } else {
      toast.error(tb('unlinked.link-after-create-failed'));
    }
  }

  const done = (message: string) => {
    setDialog(null);
    toast.success(message);
    router.refresh();
  };
  const undo = (merge: BrandMerge) => setDialog({ kind: 'undo', merge });
  const stale = () => {
    setDialog(null);
    setProblem(null);
    router.refresh();
  };

  const name = brand === null ? (createdId === null ? t('title-new') : baseline.name) : brand.name;
  const title =
    brand === null || brand.logo === null ? (
      name
    ) : (
      <span className="inline-flex min-w-0 items-center gap-3">
        {/* Decorative: the name beside it is the heading. */}
        <img
          src={previewUrl('logo', brand.logo.imageId)}
          alt=""
          className="size-9 shrink-0 rounded-md border border-line bg-surface object-contain p-0.5"
        />
        <span className="min-w-0">{name}</span>
      </span>
    );

  const tabItems = tabs.map((id) => {
    const count = mistakes[id] ?? 0;
    const unsaved = editable && changed.has(id);
    const hint = [
      ...(count > 0 ? [t('tab-errors', { count })] : []),
      ...(unsaved ? [t('tab-unsaved')] : []),
    ].join('');
    return {
      id,
      label:
        id === 'spellings' && form.aliases.length > 0
          ? `${t(`tab.${id}`)} ${form.aliases.length}`
          : t(`tab.${id}`),
      ...(count > 0
        ? { mark: { kind: 'errors' as const, count }, tone: 'critical' as const }
        : unsaved
          ? { mark: { kind: 'dirty' as const } }
          : {}),
      ...(hint === '' ? {} : { srHint: hint }),
    };
  });

  const ready = readyItems(form);
  const readyDone = ready.filter((item) => item.done).length;
  const tabProps = { form, set, errorOf, editable };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-start gap-1">
        <BackLink href={BRANDS_PATH} label={tb('back-to-brands')} />
        <PageHeader
          title={title}
          badges={
            brand === null ? null : (
              <Badge tone={STATUS_TONE[brand.status]}>{tb(`status.${brand.status}`)}</Badge>
            )
          }
          actions={
            brand === null ? null : (
              <BrandHeaderActions
                brand={brand}
                canEdit={canEdit}
                dirty={dirty}
                storefrontOrigin={storefrontOrigin}
                undoable={ownMerge !== undefined}
                onAction={(action) => {
                  if (action.kind !== 'undo') setDialog(action);
                  else if (ownMerge !== undefined) undo(ownMerge);
                }}
              />
            )
          }
          className="w-full"
        />
      </div>
      {brand?.status === 'archived' ? (
        <Banner tone="info">
          {brand.mergedIntoId === null
            ? t(canEdit ? 'archived-restore' : 'archived')
            : t.rich(
                // A proposal that was never approved had no page on the site.
                brand.proposedBySellerId !== null && brand.approvedBy === null
                  ? 'merged-proposal'
                  : 'merged',
                {
                  name: brand.mergedIntoName ?? t('another-brand'),
                  link: (chunks) => (
                    <a
                      className="text-link underline"
                      href={brandPath(brand.mergedIntoId ?? brand.id)}
                    >
                      {chunks}
                    </a>
                  ),
                },
              )}
        </Banner>
      ) : null}
      {brand === null && createdId === null && fromName !== null ? (
        <Banner tone="info">{tb('unlinked.from-name', { name: fromName.name })}</Banner>
      ) : null}
      {createdId === null ? null : <Banner tone="info">{t('created-spellings-left')}</Banner>}
      {problem === null ? null : (
        <Banner tone="critical">
          <p className="m-0">{tr(problem.key)}</p>
          {problem.others.length === 0 ? null : (
            <ul className="mt-2 list-disc ps-5">
              {problem.others.map((other) => (
                <li key={other.id} className="break-words">
                  <a className="text-link underline" href={brandPath(other.id)}>
                    {other.name}
                  </a>
                </li>
              ))}
            </ul>
          )}
          {problem.reload ? (
            <Button className="mt-2" variant="secondary" onClick={stale}>
              {t('reload')}
            </Button>
          ) : null}
        </Banner>
      )}
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => void save(event)}
        noValidate
        aria-label={t('page-name')}
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Tabs
              label={t('tabs')}
              items={tabItems}
              activeId={tab}
              panelId={PANEL_ID}
              onSelect={(id) => choose(id as BrandTab)}
            />
            {brand === null ? null : (
              // A phone has the summary under the tabs: this line says what it holds.
              <p className="m-0 flex flex-wrap items-center gap-x-2 text-sm text-fg-muted lg:hidden">
                <span>
                  {t('products.counts', {
                    products: brand.publishedProductCount,
                    sellers: brand.sellerCount,
                  })}
                </span>
                {brand.status === 'archived' ? null : (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{t('ready.short', { done: readyDone, total: ready.length })}</span>
                  </>
                )}
                {brand.status !== 'archived' && readyDone < ready.length ? (
                  <a
                    className="text-link underline"
                    href={`#${READY_ID}`}
                    onClick={(event) => {
                      event.preventDefault();
                      const target = document.getElementById(READY_ID);
                      target?.scrollIntoView({ block: 'start' });
                      target?.focus({ preventScroll: true });
                    }}
                  >
                    {t('ready.see-missing')}
                  </a>
                ) : null}
              </p>
            )}
            <div
              ref={panel}
              id={PANEL_ID}
              role="tabpanel"
              aria-labelledby={tabIdOf(PANEL_ID, tab)}
              className="rounded-lg border border-line bg-surface p-4 sm:p-5"
            >
              {/* Every tab stays mounted (hidden when not on show), so moving loses nothing. */}
              <div hidden={tab !== 'details'}>
                <BrandDetailsTab
                  {...tabProps}
                  slugEditable={slugEditable}
                  savedName={brand?.name ?? null}
                />
              </div>
              <div hidden={tab !== 'logo'}>
                <BrandLogoTab
                  {...tabProps}
                  busy={busy}
                  uploading={uploading}
                  onPick={(slot, files) => void pick(slot, files)}
                />
              </div>
              <div hidden={tab !== 'translations'}>
                <BrandTranslationsTab {...tabProps} />
              </div>
              <div hidden={tab !== 'seo'}>
                <BrandSeoTab form={form} storefrontOrigin={storefrontOrigin} />
              </div>
              <div hidden={tab !== 'spellings'}>
                <BrandSpellingsTab
                  form={form}
                  set={set}
                  editable={editable}
                  typed={typed}
                  typedError={typedError}
                  onTyped={(value, error) => {
                    setTyped(value);
                    setTypedError(error);
                  }}
                />
              </div>
              {brand === null ? null : (
                <div hidden={tab !== 'history'}>
                  <BrandHistory
                    brandId={brand.id}
                    proposedBySellerName={brand.proposedBySellerName}
                    reloadKey={reloadKey}
                    zone={zone}
                    merges={mergeItems}
                    onUndo={canEdit ? undo : undefined}
                  />
                </div>
              )}
            </div>
          </div>
          {brand === null ? null : (
            <BrandSummary
              brand={brand}
              form={form}
              zone={zone}
              canEdit={canEdit}
              merges={merges.state}
              onUndo={undo}
              onRetryMerges={merges.retry}
              onTab={open}
            />
          )}
        </div>
        {editable ? (
          <FormSaveBar
            dirty={dirty}
            saving={busy}
            saveLabel={creating ? tf('create') : tf('save')}
            {...(creating ? { emptySummary: t('new-unsaved') } : {})}
            onDiscard={() => {
              if (creating) {
                window.location.assign(BRANDS_PATH);
                return;
              }
              setForm(baseline);
              setErrors({});
              setProblem(null);
              setTyped('');
              setTypedError(null);
              setSpellingsRefused(false);
            }}
          />
        ) : null}
      </form>
      {leaveGuard}
      {brand !== null && dialog?.kind === 'confirm' ? (
        <BrandConfirmDialog
          kind={dialog.action}
          brand={brand}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onStale={stale}
          onDone={(next) => done(tb(`done.${dialog.action}`, { name: next.name }))}
        />
      ) : null}
      {brand !== null && dialog?.kind === 'merge' ? (
        <BrandMergeDialog
          rows={[brand]}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onFinished={() => router.refresh()}
        />
      ) : null}
      {brand !== null && dialog?.kind === 'archive' ? (
        <BrandArchiveDialog
          rows={[brand]}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onDone={() => toast.success(tb('done.archive', { count: 1, name: brand.name }))}
          onFinished={() => router.refresh()}
        />
      ) : null}
      {brand !== null && dialog?.kind === 'restore' ? (
        <BrandRestoreDialog
          brand={brand}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onStale={stale}
          onDone={stale}
        />
      ) : null}
      {dialog?.kind === 'undo' ? (
        <BrandUndoDialog
          merge={dialog.merge}
          csrfToken={csrfToken}
          zone={zone}
          onClose={() => setDialog(null)}
          onDone={() => {
            stale();
            merges.retry();
          }}
        />
      ) : null}
    </div>
  );
}
