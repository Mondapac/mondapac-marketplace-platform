'use client';

import {
  Badge,
  Banner,
  Button,
  Icon,
  Select,
  SwitchRow,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../../api/client.ts';
import { FormSaveBar } from '../../shared/form-save-bar.tsx';
import { shortInstantInZone } from '../../shared/format.ts';
import { languageName } from '../../shared/intl.ts';
import {
  API_TAGS,
  TAG_DESCRIPTION_MAX,
  TAG_NAME_MAX,
  TAG_SLUG_MAX,
  blankForm,
  bodyOf,
  errorKey,
  formOf,
  formProblem,
  localeState,
  sameForm,
  slugFrom,
  tagAddress,
  type AdminTag,
  type FormProblem,
  type Locales,
  type TagForm,
  type TagPick,
} from './tag-model.ts';

/** The similar active tags of the name typed, read a moment after typing stops. */
function useSimilar(name: string, exceptId: string | null): readonly TagPick[] {
  const [similar, setSimilar] = useState<readonly TagPick[]>([]);
  useEffect(() => {
    const text = name.trim();
    if (text.length < 2) {
      setSimilar([]);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ name: text });
      if (exceptId !== null) params.set('except', exceptId);
      void callApi<{ readonly tags: readonly TagPick[] }>(
        'GET',
        `${API_TAGS}/similar?${params.toString()}`,
      ).then((result) => {
        if (current) setSimilar(result.ok ? result.body.tags : []);
      });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [name, exceptId]);
  return similar;
}

export interface TagPanelProps {
  /** The tag, or null for a new one. */
  readonly tag: AdminTag | null;
  readonly locales: Locales;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  /** The IANA zone of "Last used" (ADR-0005). */
  readonly zone: string;
  readonly onDirtyChange: (dirty: boolean) => void;
  /** After a save: the tag as the API answered it. */
  readonly onSaved: (saved: AdminTag, created: boolean) => void;
  /** A refusal that means the list is out of date (the tag is gone or was merged). */
  readonly onStale: () => void;
  /** "Use Lamb instead" / "Open Lamb": the panel shows that tag. */
  readonly onOpenTag: (id: string) => void;
  /** Undo merge… of a merged tag. */
  readonly onUnmerge: (tag: AdminTag) => void;
  /** ✕ and Escape; the page asks first when something is unsaved. */
  readonly onClose: () => void;
}

/**
 * The edit panel of one tag beside the list (full screen on a phone): the language whose texts are
 * shown, the name and short description in it, the address (a change keeps the old one as a
 * redirect) and Shown on site. A name like another tag's warns, with "Use Lamb instead" for a new
 * tag. Saved with the save bar; Shown on site is part of the form here, while the row's action
 * saves it at once. A merged tag is read only, with Undo merge.
 */
export function TagPanel({
  tag,
  locales,
  canEdit,
  csrfToken,
  zone,
  onDirtyChange,
  onSaved,
  onStale,
  onOpenTag,
  onUnmerge,
  onClose,
}: TagPanelProps) {
  const t = useTranslations('blog.tags');
  const uiLocale = useLocale();
  const create = tag === null;
  const start = (): TagForm => (tag === null ? blankForm() : formOf(tag));
  const [saved, setSaved] = useState<TagForm>(start);
  const [form, setForm] = useState<TagForm>(start);
  // Shown on site is sent only when the switch was turned here: a row's Hide, Show or Undo while
  // the panel is open must never be undone by the next save of a name.
  const [hiddenTouched, setHiddenTouched] = useState(false);
  const [locale, setLocale] = useState(locales.default);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const heading = useRef<HTMLHeadingElement>(null);
  const panelId = useId();
  const editable = canEdit && (tag === null || tag.state === 'active');
  // A new tag with nothing typed closes without asking.
  const dirty = editable && !sameForm(form, saved, locales.supported);
  const mainName = form.names[locales.default] ?? '';
  const nameChanged = create || mainName.trim() !== (tag?.name ?? '');
  const similar = useSimilar(editable && nameChanged ? mainName : '', tag?.id ?? null);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(() => {
    heading.current?.focus();
  }, [tag?.id]);
  // The list changed Shown on site (row action, bulk action or Undo): take it, unless the switch
  // was turned here.
  const listHidden = tag?.hidden;
  useEffect(() => {
    if (listHidden === undefined) return;
    setSaved((was) => (was.hidden === listHidden ? was : { ...was, hidden: listHidden }));
    if (!hiddenTouched) {
      setForm((was) => (was.hidden === listHidden ? was : { ...was, hidden: listHidden }));
    }
  }, [listHidden, hiddenTouched]);

  const setName = (value: string) => {
    const names = { ...form.names, [locale]: value };
    // A new tag's address follows its main name until the address is typed.
    const slug =
      create && !form.slugTouched && locale === locales.default ? slugFrom(value) : form.slug;
    setForm({ ...form, names, slug });
  };
  const fieldError = (path: string): string | undefined => {
    const code = fieldErrors.get(path);
    if (code === undefined) return undefined;
    return t(code === 'blocked-term' ? 'error.blocked-term' : 'error.field');
  };

  async function save() {
    if (!dirty || saving) return;
    const found = formProblem(form, locales, create);
    setProblem(found);
    if (found !== null) {
      if (found.field !== 'slug') setLocale(found.locale);
      return;
    }
    setSaving(true);
    setFailure(null);
    setFieldErrors(new Map());
    const textsChanged =
      create ||
      !sameForm({ ...form, hidden: saved.hidden }, saved, locales.supported) ||
      form.slug.trim() !== saved.slug.trim();
    let current: AdminTag | null = tag;
    if (textsChanged) {
      const body = bodyOf(form, locales, tag);
      const result =
        tag === null
          ? await callApi<AdminTag>('POST', API_TAGS, body, csrfToken)
          : await callApi<AdminTag>('PUT', `${API_TAGS}/${tag.id}`, body, csrfToken);
      if (!result.ok) {
        setSaving(false);
        refused(result.failure);
        return;
      }
      current = result.body;
    }
    if (current !== null && (create || hiddenTouched) && form.hidden !== current.hidden) {
      const hidden = await callApi<{ readonly changed: readonly string[] }>(
        'POST',
        `${API_TAGS}/hidden`,
        { ids: [current.id], hidden: form.hidden },
        csrfToken,
      );
      if (!hidden.ok) {
        setSaving(false);
        if (tag === null) {
          // The new tag was made: it opens as itself, and only the switch is left to save.
          toast.error(t('error.hidden-not-saved'));
          onSaved(current, true);
          return;
        }
        // The texts went through: keep them as saved, so only the switch is left to save.
        setSaved({ ...formOf(current), hidden: current.hidden });
        refused(hidden.failure);
        return;
      }
      current = { ...current, hidden: form.hidden };
    }
    setSaving(false);
    if (current === null) return;
    setHiddenTouched(false);
    const next = formOf(current);
    setSaved(next);
    setForm(next);
    onSaved(current, create);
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
      const first = failed.details?.fields?.[0]?.path ?? '';
      const at = /^(names|descriptions)\.([^.]+)$/u.exec(first);
      if (at?.[2] !== undefined && locales.supported.includes(at[2])) setLocale(at[2]);
    }
    setFailure(key);
    if (key === 'gone' || key === 'not-active') onStale();
  }

  const title = create ? t('panel.new-title') : mainName.trim() || (tag?.name ?? '');
  const languageLabel = (code: string): string => {
    const state = localeState(form, code);
    const name = languageName(code, uiLocale);
    const base = code === locales.default ? t('panel.language-default', { code: name }) : name;
    return t(`panel.language-${state}`, { language: base });
  };
  const slugChanged = !create && tag !== null && form.slug.trim() !== tag.slug;

  return (
    <section
      aria-labelledby={`${panelId}-title`}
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
          {tag === null ? null : (
            <span className="flex flex-wrap gap-1">
              <Badge
                tone={tag.state === 'merged' ? 'neutral' : tag.hidden ? 'attention' : 'success'}
              >
                {t(
                  tag.state === 'merged'
                    ? 'badge.merged'
                    : tag.hidden
                      ? 'badge.hidden'
                      : 'badge.shown',
                )}
              </Badge>
              {tag.notOnAnyPost && tag.state === 'active' ? (
                <Badge tone="neutral">{t('badge.unused')}</Badge>
              ) : null}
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
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-4 pb-24">
          {tag !== null && tag.state === 'merged' ? (
            <Banner tone="info">
              <span className="flex flex-col items-start gap-2">
                <span>
                  {tag.mergedIntoName === null
                    ? t('panel.merged')
                    : t('panel.merged-into', { name: tag.mergedIntoName })}
                </span>
                {tag.mergedIntoId === null || tag.mergedIntoName === null ? null : (
                  <Button variant="secondary" onClick={() => onOpenTag(tag.mergedIntoId!)}>
                    {t('panel.open-target', { name: tag.mergedIntoName })}
                  </Button>
                )}
                {canEdit ? (
                  <Button variant="secondary" onClick={() => onUnmerge(tag)}>
                    {t('menu.unmerge')}
                  </Button>
                ) : null}
              </span>
            </Banner>
          ) : null}
          {!canEdit ? <Banner tone="info">{t('panel.read-only')}</Banner> : null}
          {failure !== null ? <Banner tone="critical">{t(`error.${failure}`)}</Banner> : null}
          {tag === null ? null : (
            <dl className="m-0 grid grid-cols-3 gap-3 rounded-md border border-line p-3 text-sm">
              <div className="flex flex-col gap-0.5">
                <dt className="text-fg-muted">{t('panel.posts-live')}</dt>
                <dd className="m-0 font-medium">{tag.counts.live}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-fg-muted">{t('panel.posts-all')}</dt>
                <dd className="m-0 font-medium">{tag.counts.all}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-fg-muted">{t('panel.last-used')}</dt>
                <dd className="m-0 font-medium">
                  {tag.lastUsedAt === null
                    ? t('never')
                    : shortInstantInZone(tag.lastUsedAt, uiLocale, zone)}
                </dd>
              </div>
            </dl>
          )}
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
          <TextField
            label={t('panel.name', { locale })}
            value={form.names[locale] ?? ''}
            maxLength={TAG_NAME_MAX}
            disabled={!editable || saving}
            optionalLabel={locale === locales.default ? undefined : t('optional')}
            error={
              problem?.field === 'name' && problem.locale === locale
                ? t('error.name')
                : problem?.field === 'description-without-name' && problem.locale === locale
                  ? t('error.description-without-name')
                  : (fieldError(`names.${locale}`) ?? (create ? fieldError('name') : undefined))
            }
            onChange={(event) => setName(event.target.value)}
          />
          {similar.length > 0 && locale === locales.default ? (
            <Banner tone="attention">
              <span className="flex flex-col items-start gap-2">
                <span>{t('similar.title')}</span>
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {similar.map((other) => (
                    <li key={other.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium wrap-anywhere">
                        {t('similar.row', { name: other.name, n: other.posts })}
                      </span>
                      <Button variant="secondary" onClick={() => onOpenTag(other.id)}>
                        {create
                          ? t('similar.use', { name: other.name })
                          : t('similar.open', { name: other.name })}
                      </Button>
                    </li>
                  ))}
                </ul>
              </span>
            </Banner>
          ) : null}
          <TextAreaField
            label={t('panel.description', { locale })}
            optionalLabel={t('optional')}
            help={t('panel.description-help')}
            rows={3}
            value={form.descriptions[locale] ?? ''}
            maxLength={TAG_DESCRIPTION_MAX}
            counter={`${(form.descriptions[locale] ?? '').length} / ${TAG_DESCRIPTION_MAX}`}
            disabled={!editable || saving}
            error={fieldError(`descriptions.${locale}`)}
            onChange={(event) =>
              setForm({
                ...form,
                descriptions: { ...form.descriptions, [locale]: event.target.value },
              })
            }
          />
          <TextField
            label={t('panel.slug')}
            value={form.slug}
            dir="ltr"
            maxLength={TAG_SLUG_MAX}
            disabled={!editable || saving}
            help={
              slugChanged && tag !== null
                ? t('panel.slug-redirect', {
                    from: tagAddress(tag.slug),
                    to: tagAddress(form.slug.trim() || '…'),
                  })
                : t(create ? 'panel.slug-help-new' : 'panel.slug-help')
            }
            error={
              problem?.field === 'slug'
                ? t('error.slug-format')
                : failure === 'slug-taken'
                  ? t('error.slug-taken')
                  : fieldError('slug')
            }
            onChange={(event) => setForm({ ...form, slug: event.target.value, slugTouched: true })}
          />
          <SwitchRow
            label={t('panel.shown')}
            help={t('panel.shown-help')}
            checked={!form.hidden}
            disabled={!editable || saving}
            onCheckedChange={(shown) => {
              setHiddenTouched(true);
              setForm({ ...form, hidden: !shown });
            }}
          />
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
              if (create) onClose();
            }}
          />
        ) : null}
      </form>
    </section>
  );
}
