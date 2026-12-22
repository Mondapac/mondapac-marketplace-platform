'use client';

import { Banner, Button, Dialog, Tabs, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ApprovalNotice,
  ReviewNoteField,
  trimmedNote,
  useApprovalAction,
  useSentForApproval,
  useSentForReview,
} from '../shared/review-note.tsx';
import { CategoryProblemBanner } from './category-problem.tsx';
import { ContentFields, SeoFields, useFieldMessage } from './category-form-parts.tsx';
import type { Outcome } from './use-category-call.ts';
import { useCategoryCall } from './use-category-call.ts';
import {
  checkForm,
  checkSlug,
  editBody,
  emptyForm,
  formOf,
  suggestSlug,
  type EditForm,
  type FieldErrors,
} from './edit-model.ts';
import { API_CATEGORIES, SLUG_MAX, type DetailBody, type WriteWrap } from './types.ts';

type FormTab = 'content' | 'seo';

/** The languages of the form: the Market's, then any language the category already has. */
function localesOf(supported: readonly string[], used: readonly string[]): readonly string[] {
  return [...supported, ...used.filter((locale) => !supported.includes(locale))];
}

/** Server field problems folded into the field errors the form shows. */
function mergeErrors(local: FieldErrors, server: FieldErrors): FieldErrors {
  // A problem with one keyword (`texts.fa.keywords.3`) shows at the keywords field.
  const folded = Object.fromEntries(
    Object.entries(server).map(([path, code]) => [
      path.replace(/\.keywords\.\d+$/, '.keywords'),
      code,
    ]),
  );
  return { ...folded, ...local };
}

/** Where to look first: the search tab for a search word, else the language of the first text. */
function showFirst(
  fields: Readonly<Record<string, string>>,
  setTab: (tab: FormTab) => void,
  setActive: (locale: string) => void,
): void {
  const first = Object.keys(fields)[0];
  if (first === undefined) return;
  if (first.startsWith('seo.')) {
    setTab('seo');
    return;
  }
  const locale = first.startsWith('texts.') ? first.split('.')[1] : undefined;
  if (locale !== undefined) {
    setTab('content');
    setActive(locale);
  } else if (first === 'slug') setTab('content');
}

function Tabbed({
  tab,
  onTab,
  children,
}: {
  readonly tab: FormTab;
  readonly onTab: (tab: FormTab) => void;
  readonly children: React.ReactNode;
}) {
  const t = useTranslations('categories.form');
  return (
    <div className="flex flex-col gap-4">
      <Tabs
        label={t('tabs')}
        items={[
          { id: 'content', label: t('tab-content') },
          { id: 'seo', label: t('tab-seo') },
        ]}
        activeId={tab}
        onSelect={(value) => onTab(value as FormTab)}
      />
      {children}
    </div>
  );
}

/** Edit details: the words per language, the menu switch and the search words. */
export function EditDetailsDialog({
  body,
  supportedLocales,
  csrfToken,
  onClose,
  onSaved,
  onReload,
}: {
  readonly body: DetailBody;
  readonly supportedLocales: readonly string[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('categories.form');
  const call = useCategoryCall(csrfToken);
  const [form, setForm] = useState<EditForm>(() => formOf(body.details));
  const locales = useMemo(
    () =>
      localesOf(
        supportedLocales,
        body.details.texts.map((entry) => entry.locale),
      ),
    [supportedLocales, body.details.texts],
  );
  const [active, setActive] = useState(body.requiredLocales[0] ?? locales[0] ?? '');
  const [tab, setTab] = useState<FormTab>('content');
  const [local, setLocal] = useState<FieldErrors>({});
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();
  // The note is asked only where the view says a save is reviewed (area catalogue).
  const reviewed = body.review?.reviewed === true;
  const errors = mergeErrors(local, call.problem?.fields ?? {});
  // A refusal of the note alone shows on the note field, not also as a banner.
  const refusedFields = Object.keys(call.problem?.fields ?? {});
  const noteOnly = refusedFields.length > 0 && refusedFields.every((path) => path === 'note');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = checkForm(form, body.requiredLocales);
    setLocal(found);
    const first = Object.keys(found)[0];
    if (first !== undefined) {
      if (first.startsWith('seo.')) setTab('seo');
      else {
        setTab('content');
        const locale = first.split('.')[1];
        if (locale !== undefined) setActive(locale);
      }
      return;
    }
    const sentNote = reviewed ? trimmedNote(note) : null;
    if (reviewed && sentNote === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    const answer: Outcome<WriteWrap> = await call.run<WriteWrap>(
      'PATCH',
      `${API_CATEGORIES}/${body.category.id}`,
      {
        version: body.category.version,
        ...editBody(form),
        ...(sentNote === null ? {} : { note: sentNote }),
      },
    );
    if (answer.ok) {
      sentForReview(answer.body);
      onSaved();
    } else if (answer.problem !== null) {
      if (answer.problem.fields['note'] !== undefined) setNoteError('rejected');
      showFirst(answer.problem.fields, setTab, setActive);
    }
  }

  const formId = 'category-edit-form';
  const problem = call.problem;
  return (
    <Dialog
      open
      title={t('edit-title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={call.pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {problem?.reload === true ? (
            <Button onClick={onReload}>{t('reload')}</Button>
          ) : (
            <Button type="submit" form={formId} loading={call.pending} disabled={call.pending}>
              {t('save')}
            </Button>
          )}
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <CategoryProblemBanner problem={noteOnly ? null : problem} />
        <Tabbed tab={tab} onTab={setTab}>
          {tab === 'content' ? (
            <ContentFields
              form={form}
              saved={formOf(body.details)}
              onChange={setForm}
              errors={errors}
              supported={locales}
              required={body.requiredLocales}
              active={active}
              onActive={setActive}
            />
          ) : (
            <SeoFields
              form={form}
              saved={formOf(body.details)}
              onChange={setForm}
              errors={errors}
              slug={body.category.slug}
              defaultLocale={body.requiredLocales[0] ?? active}
            />
          )}
        </Tabbed>
        {reviewed ? (
          <ReviewNoteField
            value={note}
            onChange={(next) => {
              setNote(next);
              setNoteError(null);
            }}
            error={noteError ?? undefined}
            disabled={call.pending}
          />
        ) : null}
      </form>
    </Dialog>
  );
}

/** Add category (a department) or Add child: a new one is created hidden, to be shown later. */
export function CreateCategoryDialog({
  parent,
  parentName,
  treeVersion,
  supportedLocales,
  requiredLocales,
  csrfToken,
  reviewed = false,
  onClose,
  onCreated,
  onReload,
}: {
  /** Where a new category is reviewed (Admin Inbox > System requests): the form asks for a note. */
  readonly reviewed?: boolean;
  /** The id of the parent; null for a department. */
  readonly parent: string | null;
  readonly parentName: string | null;
  readonly treeVersion: number;
  readonly supportedLocales: readonly string[];
  readonly requiredLocales: readonly string[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onCreated: (id: string) => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('categories.form');
  const call = useCategoryCall(csrfToken);
  const [form, setForm] = useState<EditForm>(emptyForm());
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [active, setActive] = useState(requiredLocales[0] ?? supportedLocales[0] ?? '');
  const [tab, setTab] = useState<FormTab>('content');
  const [local, setLocal] = useState<FieldErrors>({});
  const errors = mergeErrors(local, call.problem?.fields ?? {});
  const defaultLocale = requiredLocales[0] ?? active;
  const englishName = form.texts['en']?.name ?? form.texts[defaultLocale]?.name ?? '';
  const shownSlug = slugTouched ? slug : suggestSlug(englishName);
  const tm = useFieldMessage(errors);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found: Record<string, string> = { ...checkForm(form, requiredLocales) };
    const slugProblem = checkSlug(shownSlug);
    if (slugProblem !== undefined) found['slug'] = slugProblem;
    setLocal(found);
    const first = Object.keys(found)[0];
    if (first !== undefined) {
      if (first.startsWith('seo.')) setTab('seo');
      else {
        setTab('content');
        const locale = first.startsWith('texts.') ? first.split('.')[1] : undefined;
        if (locale !== undefined) setActive(locale);
      }
      return;
    }
    const sentNote = reviewed ? trimmedNote(note) : null;
    if (reviewed && sentNote === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    const answer = await call.run<WriteWrap>('POST', API_CATEGORIES, {
      parentId: parent,
      slug: shownSlug,
      ...editBody(form),
      treeVersion,
      ...(sentNote === null ? {} : { note: sentNote }),
    });
    if (answer.ok) {
      sentForReview(answer.body);
      onCreated(answer.body.category.id);
    } else if (answer.problem !== null) {
      if (answer.problem.fields['note'] !== undefined) setNoteError('rejected');
      showFirst(answer.problem.fields, setTab, setActive);
    }
  }

  const formId = 'category-create-form';
  const problem = call.problem;
  return (
    <Dialog
      open
      title={
        parent === null ? t('create-title') : t('create-child-title', { parent: parentName ?? '' })
      }
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={call.pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {problem?.reload === true ? (
            <Button onClick={onReload}>{t('reload')}</Button>
          ) : (
            <Button type="submit" form={formId} loading={call.pending} disabled={call.pending}>
              {t('create')}
            </Button>
          )}
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <Banner tone="info">{t('created-hidden')}</Banner>
        <CategoryProblemBanner problem={problem} />
        <Tabbed tab={tab} onTab={setTab}>
          {tab === 'content' ? (
            <>
              <TextField
                name="slug"
                label={t('slug')}
                help={t('slug-help')}
                value={shownSlug}
                dir="ltr"
                lang="en"
                maxLength={SLUG_MAX}
                autoComplete="off"
                error={tm('slug')}
                onChange={(event) => {
                  setSlugTouched(true);
                  setSlug(event.target.value);
                }}
              />
              <ContentFields
                form={form}
                onChange={setForm}
                errors={errors}
                supported={supportedLocales}
                required={requiredLocales}
                active={active}
                onActive={setActive}
              />
            </>
          ) : (
            <SeoFields
              form={form}
              onChange={setForm}
              errors={errors}
              slug={shownSlug}
              defaultLocale={defaultLocale}
            />
          )}
        </Tabbed>
        {reviewed ? (
          <ReviewNoteField
            value={note}
            onChange={(next) => {
              setNote(next);
              setNoteError(null);
            }}
            error={noteError ?? undefined}
          />
        ) : null}
      </form>
    </Dialog>
  );
}

/** Change URL name: the old name keeps working (it redirects), but search engines learn the new one. */
export function ChangeSlugDialog({
  body,
  csrfToken,
  onClose,
  onSaved,
  onReload,
}: {
  readonly body: DetailBody;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('categories.form');
  const call = useCategoryCall(csrfToken);
  const [slug, setSlug] = useState(body.category.slug);
  const [local, setLocal] = useState<FieldErrors>({});
  const errors = mergeErrors(local, call.problem?.fields ?? {});
  const message = useFieldMessage(errors);
  // Escape, Cancel or a click outside asks first when a new name was typed.
  const [asking, setAsking] = useState(false);
  const typed = slug !== body.category.slug;
  const requestClose = () => {
    if (typed && !call.pending) setAsking(true);
    else onClose();
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = checkSlug(slug);
    const unchanged = slug === body.category.slug;
    setLocal(problem === undefined ? (unchanged ? { slug: 'unchanged' } : {}) : { slug: problem });
    if (problem !== undefined || unchanged) return;
    const answer = await call.run<WriteWrap>(
      'POST',
      `${API_CATEGORIES}/${body.category.id}/change-slug`,
      { slug, treeVersion: body.treeVersion },
    );
    if (answer.ok) onSaved();
  }

  const formId = 'category-slug-form';
  const problem = call.problem;
  return (
    <Dialog
      open
      title={t('slug-title')}
      onClose={requestClose}
      actions={
        <>
          <Button variant="secondary" disabled={call.pending} onClick={requestClose}>
            {t('cancel')}
          </Button>
          {problem?.reload === true ? (
            <Button onClick={onReload}>{t('reload')}</Button>
          ) : (
            <Button type="submit" form={formId} loading={call.pending} disabled={call.pending}>
              {t('slug-save')}
            </Button>
          )}
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <Banner tone="attention">{t('slug-warning')}</Banner>
        {asking ? (
          <Banner tone="attention">
            <p className="m-0">{t('slug-discard-ask')}</p>
            <div className="mt-2 flex gap-2">
              <Button variant="secondary" onClick={() => setAsking(false)}>
                {t('keep-editing')}
              </Button>
              <Button variant="secondary" onClick={onClose}>
                {t('discard-typed')}
              </Button>
            </div>
          </Banner>
        ) : null}
        <CategoryProblemBanner problem={problem} />
        <TextField
          name="slug"
          label={t('slug')}
          help={t('slug-help')}
          value={slug}
          dir="ltr"
          lang="en"
          maxLength={SLUG_MAX}
          autoComplete="off"
          error={message('slug')}
          onChange={(event) => setSlug(event.target.value)}
        />
      </form>
    </Dialog>
  );
}

export type ConfirmKind = 'hide' | 'show' | 'discard';

/** Hide, Show or Discard: one question, then one write. Discard focuses Cancel first. */
export function ConfirmCategoryDialog({
  kind,
  body,
  name,
  descendants,
  csrfToken,
  onClose,
  onDone,
  onReload,
}: {
  /** Discard where it waits for approval: it asks for a note and leaves the category as it is. */
  readonly kind: ConfirmKind;
  readonly body: DetailBody;
  readonly name: string;
  /** How many categories sit below this one. */
  readonly descendants: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('categories.confirm');
  const call = useCategoryCall(csrfToken);
  const cancel = useRef<HTMLButtonElement>(null);
  // A discard waits for another admin's approval where the Market reviews area catalogue.
  const approval = kind === 'discard' && body.review?.reviewed === true;
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForApproval = useSentForApproval();
  const actionLabel = useApprovalAction();

  async function confirm() {
    const sentNote = approval ? trimmedNote(note) : null;
    if (approval && sentNote === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    const answer = await call.run<WriteWrap>(
      'POST',
      `${API_CATEGORIES}/${body.category.id}/${kind}`,
      { treeVersion: body.treeVersion, ...(sentNote === null ? {} : { note: sentNote }) },
    );
    if (!answer.ok) {
      if (answer.problem?.fields['note'] !== undefined) setNoteError('rejected');
      return;
    }
    // Sent for approval: nothing changed yet, so the category stays as it is.
    if (sentForApproval(answer.body)) onClose();
    else onDone();
  }

  const problem = call.problem;
  return (
    <Dialog
      open
      title={t(`${kind}.title`, { name })}
      onClose={onClose}
      {...(kind === 'discard' ? { initialFocus: cancel } : {})}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={call.pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {problem?.reload === true ? (
            <Button onClick={onReload}>{t('reload')}</Button>
          ) : (
            <Button
              variant={kind === 'discard' && !approval ? 'destructive-solid' : 'primary'}
              loading={call.pending}
              disabled={call.pending}
              onClick={() => void confirm()}
            >
              {actionLabel(t(`${kind}.action`), approval)}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <CategoryProblemBanner problem={problem} />
        <p className="m-0">
          {approval
            ? t('discard.approval-body', { name })
            : t(`${kind}.body`, { name, count: descendants })}
        </p>
        {approval ? <ApprovalNotice /> : null}
        {kind === 'hide' && descendants > 0 ? (
          <p className="m-0">{t('hide.cascade', { count: descendants })}</p>
        ) : null}
        {approval ? (
          <ReviewNoteField
            approval
            value={note}
            onChange={(next) => {
              setNote(next);
              setNoteError(null);
            }}
            error={noteError ?? undefined}
          />
        ) : null}
      </div>
    </Dialog>
  );
}

/**
 * Asks for the note of a change that has no dialog of its own (Move up, Move down) where the
 * Market reviews area catalogue (Admin Inbox > System requests), then runs it. `onSubmit` answers
 * `note-refused` when the server refused the note: the dialog then stays open and says so on the
 * field, as the other dialogs do; any other answer is the owner's to show.
 */
export function ReviewNoteDialog({
  title,
  action,
  pending,
  onClose,
  onSubmit,
}: {
  readonly title: string;
  readonly action: string;
  readonly pending: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (note: string) => Promise<'done' | 'note-refused'>;
}) {
  const t = useTranslations('categories.confirm');
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            loading={pending}
            disabled={pending}
            onClick={() => {
              const sent = trimmedNote(note);
              if (sent === null) {
                setNoteError('required');
                return;
              }
              void onSubmit(sent).then((outcome) => {
                if (outcome === 'note-refused') setNoteError('rejected');
              });
            }}
          >
            {action}
          </Button>
        </>
      }
    >
      <ReviewNoteField
        value={note}
        onChange={(next) => {
          setNote(next);
          setNoteError(null);
        }}
        error={noteError ?? undefined}
      />
    </Dialog>
  );
}
