'use client';

import {
  Badge,
  Banner,
  Icon,
  Select,
  SwitchRow,
  Tabs,
  TextAreaField,
  TextField,
  tabIdOf,
  useDesktop,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../../api/client.ts';
import { FormSaveBar } from '../../shared/form-save-bar.tsx';
import { GooglePreview, SharePreview } from '../../seo/previews.tsx';
import { ImageChooser } from '../editor/image-chooser.tsx';
import { mediaUrl } from '../types.ts';
import {
  API_CATEGORIES,
  CATEGORY_NAME_MAX,
  EMPTY_TEXTS,
  SLUG_MAX,
  TEXT_LIMITS,
  blankForm,
  bodyOf,
  errorKey,
  formOf,
  formProblem,
  hasChildren,
  levelOf,
  localeState,
  rebaseForm,
  sameForm,
  slugFrom,
  type BlogCategory,
  type CategoryForm,
  type FormProblem,
  type Locales,
  type TextKey,
} from './category-model.ts';

type Tab = 'details' | 'seo';

export interface CategoryPanelProps {
  /** The category, or null for a new one. */
  readonly category: BlogCategory | null;
  /** A new category's parent when it was added from a category's menu. */
  readonly newParentId?: string | null;
  readonly categories: readonly BlogCategory[];
  readonly locales: Locales;
  readonly canEdit: boolean;
  readonly canUpload: boolean;
  readonly csrfToken: string;
  readonly nameOf: (category: BlogCategory) => string;
  readonly onDirtyChange: (dirty: boolean) => void;
  /** After a save: the category as the API answered it. */
  readonly onSaved: (saved: BlogCategory, created: boolean) => void;
  /** A refusal that means the list is out of date (the category is gone or no longer active). */
  readonly onStale: () => void;
  /** ✕ and Escape; the page asks first when something is unsaved. */
  readonly onClose: () => void;
  /** Discard on a new category: closes without asking, as nothing is kept. */
  readonly onDiscardNew: () => void;
}

/**
 * The edit panel of one category beside the list (full screen on a phone): the language whose
 * texts are shown, then the Details tab (name, address, parent, description, cover, Shown on site)
 * and the Search (SEO) tab (search title and description, with the Google and share previews).
 * Saved with the save bar; the address keeps the old one working after a change.
 */
export function CategoryPanel({
  category,
  newParentId = null,
  categories,
  locales,
  canEdit,
  canUpload,
  csrfToken,
  nameOf,
  onDirtyChange,
  onSaved,
  onStale,
  onClose,
  onDiscardNew,
}: CategoryPanelProps) {
  const t = useTranslations('blog.categories');
  const create = category === null;
  const start = (): CategoryForm =>
    category === null ? blankForm(newParentId) : formOf(category, locales.supported);
  const [saved, setSaved] = useState<CategoryForm>(start);
  const [form, setForm] = useState<CategoryForm>(start);
  const [locale, setLocale] = useState(locales.default);
  const [tab, setTab] = useState<Tab>('details');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLElement>(null);
  const desktop = useDesktop();
  const panelId = useId();
  const editable = canEdit && (category === null || category.state === 'active');
  const dirty = editable && !sameForm(form, saved, locales.supported);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(() => {
    heading.current?.focus();
  }, [category?.id]);
  // Below 1024 px the panel covers the screen: the page behind it is inert (no Tab, no reader).
  useEffect(() => {
    if (desktop || root.current === null) return undefined;
    const made: HTMLElement[] = [];
    for (let at: HTMLElement | null = root.current; at !== null && at !== document.body;) {
      const parent: HTMLElement | null = at.parentElement;
      for (const sibling of Array.from(parent?.children ?? [])) {
        // A dialog over the panel and the toasts (fixed regions) stay reachable.
        const kept = sibling.matches('dialog, [role="region"].fixed');
        if (sibling !== at && sibling instanceof HTMLElement && !sibling.inert && !kept) {
          sibling.inert = true;
          made.push(sibling);
        }
      }
      at = parent;
    }
    return () => {
      for (const each of made) each.inert = false;
    };
  }, [desktop]);
  // A change made from the list while the panel is open (the row switch, a drag, Move under):
  // the fields not being edited follow it, so Save never sends the old value back.
  const stored = useRef(category);
  useEffect(() => {
    if (category === null || stored.current === category) return;
    stored.current = category;
    const next = formOf(category, locales.supported);
    setForm((current) => rebaseForm(current, saved, next, locales.supported));
    setSaved(next);
  }, [category, saved, locales.supported]);

  const texts = form.texts[locale] ?? EMPTY_TEXTS;
  const setText = (key: TextKey, value: string) =>
    setForm({ ...form, texts: { ...form.texts, [locale]: { ...texts, [key]: value } } });
  const setName = (value: string) => {
    const names = { ...form.names, [locale]: value };
    // A new category's address follows its main name until the address is typed.
    const slug =
      create && !form.slugTouched && locale === locales.default ? slugFrom(value) : form.slug;
    setForm({ ...form, names, slug });
  };
  const fieldError = (path: string): string | undefined => {
    const code = fieldErrors.get(path);
    if (code === undefined) return undefined;
    return t(code === 'blocked-term' ? 'error.blocked-term' : 'error.field');
  };

  const hasSubs = category !== null && hasChildren(categories, category.id);
  const parentOptions = [
    { value: '', label: t('panel.top-level') },
    ...levelOf(categories, null)
      .filter((top) => top.id !== category?.id)
      .map((top) => ({ value: top.id, label: nameOf(top) })),
  ];

  async function save() {
    // A new category with nothing typed still checks, so Save says what is missing.
    if ((!dirty && !create) || saving) return;
    const found = formProblem(form, locales, create);
    setProblem(found);
    if (found !== null) {
      if (found.field !== 'slug') setLocale(found.locale);
      setTab('details');
      return;
    }
    setSaving(true);
    setFailure(null);
    setFieldErrors(new Map());
    const body = bodyOf(form, locales, create ? null : saved);
    const result =
      category === null
        ? await callApi<BlogCategory>('POST', API_CATEGORIES, body, csrfToken)
        : await callApi<BlogCategory>('PUT', `${API_CATEGORIES}/${category.id}`, body, csrfToken);
    setSaving(false);
    if (result.ok) {
      const next = formOf(result.body, locales.supported);
      stored.current = result.body;
      setSaved(next);
      setForm(next);
      onSaved(result.body, create);
      return;
    }
    refused(result.failure);
  }

  function refused(failed: ApiFailure) {
    if (failed.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const key = errorKey(failed.status, failed.code);
    if (key === 'invalid') {
      const fields = new Map<string, string>();
      for (const field of failed.details?.fields ?? []) fields.set(field.path, field.code);
      setFieldErrors(fields);
      // Show the language and tab of the first refused field.
      const first = failed.details?.fields?.[0]?.path ?? '';
      const at = /^(names|texts)\.([^.]+)(?:\.(\w+))?$/u.exec(first);
      if (at?.[2] !== undefined && locales.supported.includes(at[2])) setLocale(at[2]);
      setTab(at?.[3] === 'seoTitle' || at?.[3] === 'seoDescription' ? 'seo' : 'details');
    }
    setFailure(key);
    if (key === 'gone' || key === 'not-active') onStale();
  }

  const title = create
    ? t('panel.new-title')
    : (form.names[locales.default] ?? '').trim() || nameOf(category);
  const address = form.slug.trim() || '…';
  const seoTitle = texts.seoTitle.trim() || (form.names[locale] ?? '').trim() || title;
  const seoDescription = texts.seoDescription.trim() || texts.description.trim();
  const languageLabel = (code: string): string => {
    const state = localeState(form, code);
    const base = code === locales.default ? t('panel.language-default', { code }) : code;
    return state === 'missing'
      ? t('panel.language-missing', { language: base })
      : state === 'partial'
        ? t('panel.language-partial', { language: base })
        : t('panel.language-done', { language: base });
  };

  return (
    <section
      ref={root}
      aria-labelledby={`${panelId}-title`}
      {...(desktop ? {} : { role: 'dialog', 'aria-modal': true })}
      className="fixed inset-0 z-30 flex flex-col bg-surface lg:sticky lg:top-4 lg:z-auto lg:max-h-[calc(100dvh-2rem)] lg:rounded-lg lg:border lg:border-line"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <header className="flex items-start gap-2 border-b border-line px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2
            id={`${panelId}-title`}
            ref={heading}
            tabIndex={-1}
            className="text-lg font-semibold wrap-anywhere"
          >
            {title}
          </h2>
          {category === null ? null : (
            <span>
              <Badge tone={category.shownOnSite ? 'success' : 'neutral'}>
                {t(
                  category.state === 'merged'
                    ? 'badge.merged'
                    : category.state === 'archived'
                      ? 'badge.archived'
                      : category.shownOnSite
                        ? 'badge.shown'
                        : 'badge.hidden',
                )}
              </Badge>
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label={t('panel.close')}
          onClick={onClose}
          className="flex size-(--mp-size-control) shrink-0 items-center justify-center rounded-md text-fg-secondary hover:bg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="x" />
        </button>
      </header>
      <form
        noValidate
        aria-label={title}
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-24">
          <Tabs
            label={t('panel.tabs')}
            panelId={panelId}
            activeId={tab}
            onSelect={(id) => setTab(id as Tab)}
            items={[
              { id: 'details', label: t('panel.tab-details') },
              { id: 'seo', label: t('panel.tab-seo') },
            ]}
          />
          <div
            id={panelId}
            role="tabpanel"
            aria-labelledby={tabIdOf(panelId, tab)}
            className="flex flex-col gap-4 pt-4"
          >
            {!editable && category !== null ? (
              <Banner tone="info">
                {t(category.state === 'active' ? 'panel.read-only' : 'panel.not-active')}
              </Banner>
            ) : null}
            {failure !== null ? <Banner tone="critical">{t(`error.${failure}`)}</Banner> : null}
            {locales.supported.length > 1 ? (
              <Select
                label={t('panel.language')}
                value={locale}
                options={locales.supported.map((code) => ({
                  value: code,
                  label: languageLabel(code),
                }))}
                onChange={(event) => setLocale(event.target.value)}
              />
            ) : null}
            {tab === 'details' ? (
              <>
                <TextField
                  label={t('panel.name', { locale })}
                  value={form.names[locale] ?? ''}
                  maxLength={CATEGORY_NAME_MAX}
                  disabled={!editable || saving}
                  optionalLabel={locale === locales.default ? undefined : t('optional')}
                  error={
                    problem?.field === 'name' && problem.locale === locale
                      ? t('error.name')
                      : problem?.field === 'texts-without-name' && problem.locale === locale
                        ? t('error.texts-without-name')
                        : fieldError(`names.${locale}`)
                  }
                  onChange={(event) => setName(event.target.value)}
                />
                <TextField
                  label={t('panel.slug')}
                  value={form.slug}
                  dir="ltr"
                  maxLength={SLUG_MAX}
                  disabled={!editable || saving}
                  help={t(create ? 'panel.slug-help-new' : 'panel.slug-help')}
                  error={
                    problem?.field === 'slug'
                      ? t('error.slug-format')
                      : failure === 'slug-taken'
                        ? t('error.slug-taken')
                        : fieldError('slug')
                  }
                  onChange={(event) =>
                    setForm({ ...form, slug: event.target.value, slugTouched: true })
                  }
                />
                <Select
                  label={t('panel.parent')}
                  value={form.parentId ?? ''}
                  options={parentOptions}
                  disabled={!editable || saving || hasSubs}
                  help={hasSubs ? t('panel.parent-locked') : t('panel.parent-help')}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      parentId: event.target.value === '' ? null : event.target.value,
                    })
                  }
                />
                <TextAreaField
                  label={t('panel.description', { locale })}
                  optionalLabel={t('optional')}
                  help={t('panel.description-help')}
                  rows={3}
                  value={texts.description}
                  maxLength={TEXT_LIMITS.description}
                  counter={`${texts.description.length} / ${TEXT_LIMITS.description}`}
                  disabled={!editable || saving}
                  error={fieldError(`texts.${locale}.description`)}
                  onChange={(event) => setText('description', event.target.value)}
                />
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-2 text-sm font-medium">{t('panel.cover')}</legend>
                  <ImageChooser
                    effect="save"
                    imageId={form.coverImageId}
                    onChange={(id) => setForm({ ...form, coverImageId: id })}
                    disabled={!editable || saving}
                    canUpload={canUpload}
                    csrfToken={csrfToken}
                    error={fieldError('coverImageId')}
                    name={t('panel.cover-name')}
                    altEmpty={false}
                    focusAlt={() => undefined}
                  />
                </fieldset>
                <SwitchRow
                  label={t('panel.shown')}
                  help={t('panel.shown-help')}
                  checked={form.shown}
                  disabled={!editable || saving}
                  onCheckedChange={(shown) => setForm({ ...form, shown })}
                />
              </>
            ) : (
              <>
                <p className="m-0 text-sm text-fg-muted">{t('panel.seo-help')}</p>
                <TextField
                  label={t('panel.seo-title', { locale })}
                  optionalLabel={t('optional')}
                  value={texts.seoTitle}
                  maxLength={TEXT_LIMITS.seoTitle}
                  disabled={!editable || saving}
                  error={fieldError(`texts.${locale}.seoTitle`)}
                  onChange={(event) => setText('seoTitle', event.target.value)}
                />
                <TextAreaField
                  label={t('panel.seo-description', { locale })}
                  optionalLabel={t('optional')}
                  rows={3}
                  value={texts.seoDescription}
                  maxLength={TEXT_LIMITS.seoDescription}
                  counter={`${texts.seoDescription.length} / ${TEXT_LIMITS.seoDescription}`}
                  disabled={!editable || saving}
                  error={fieldError(`texts.${locale}.seoDescription`)}
                  onChange={(event) => setText('seoDescription', event.target.value)}
                />
                <section aria-label={t('panel.google')} className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">{t('panel.google')}</h3>
                  <GooglePreview
                    address={t('panel.seo-address', { slug: address })}
                    title={seoTitle}
                    description={seoDescription}
                  />
                </section>
                <section aria-label={t('panel.share')} className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">{t('panel.share')}</h3>
                  <SharePreview
                    imageId={form.coverImageId === '' ? null : form.coverImageId}
                    {...(form.coverImageId === ''
                      ? {}
                      : { imageSrc: mediaUrl(form.coverImageId, 'large') })}
                    alt=""
                    site={t('panel.seo-site')}
                    title={seoTitle}
                    description={seoDescription}
                    emptyLabel={t('panel.no-cover')}
                  />
                </section>
              </>
            )}
          </div>
        </div>
        {editable ? (
          <FormSaveBar
            dirty={dirty}
            saving={saving}
            saveLabel={t('panel.save')}
            {...(create ? { emptySummary: t('panel.new-summary') } : {})}
            onDiscard={() => {
              setForm(saved);
              setProblem(null);
              setFailure(null);
              setFieldErrors(new Map());
              if (create) onDiscardNew();
            }}
          />
        ) : null}
      </form>
    </section>
  );
}
