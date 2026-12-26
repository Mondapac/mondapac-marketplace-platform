'use client';

import { Banner, Button, Card } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState, type FormEvent } from 'react';
import { ReviewNoteField, trimmedNote, useSentForReview } from '../shared/review-note.tsx';
import { FormSaveBar } from '../shared/form-save-bar.tsx';
import { CategoryImageSection } from './category-image.tsx';
import { ContentFields, SeoFields } from './category-form-parts.tsx';
import { CategoryProblemBanner } from './category-problem.tsx';
import { checkForm, editBody, type EditForm, type FieldErrors } from './edit-model.ts';
import { useCategoryCall } from './use-category-call.ts';
import { API_CATEGORIES, type DetailBody, type WriteWrap } from './types.ts';
import { listText } from '../shared/intl.ts';

/** The languages of the form: the Market's, then any language the category already has. */
function localesOf(supported: readonly string[], used: readonly string[]): readonly string[] {
  return [...supported, ...used.filter((locale) => !supported.includes(locale))];
}

/** A key of a server field problem as the form's field path (`texts.fa.keywords.3` is keywords). */
function foldErrors(server: FieldErrors): FieldErrors {
  return Object.fromEntries(
    Object.entries(server).map(([path, code]) => [
      path.replace(/\.keywords\.\d+$/, '.keywords'),
      code,
    ]),
  );
}

/**
 * The Details tab: the words per language, the menu switch, the search-engine block with its
 * preview and URL name, the image (saved at once, on its own) and the counts. One Save bar saves
 * the words; Discard puts back what is saved. The form's text is the page's (it survives a toggle
 * or an image upload, which read the category again but leave the text alone).
 */
export function CategoryDetailsPanel({
  body,
  form,
  saved,
  dirty,
  readOnly,
  canEdit,
  csrfToken,
  supportedLocales,
  active,
  onActive,
  onForm,
  onChangeSlug,
  onSaved,
  onReload,
  onImage,
}: {
  readonly body: DetailBody;
  readonly form: EditForm;
  readonly saved: EditForm;
  readonly dirty: boolean;
  readonly readOnly: boolean;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly supportedLocales: readonly string[];
  readonly active: string;
  readonly onActive: (locale: string) => void;
  readonly onForm: (next: EditForm) => void;
  readonly onChangeSlug: () => void;
  /** The words were saved (or sent for review): the page reads the category again. */
  readonly onSaved: () => void;
  /** Read the category again; `keep` leaves the typed text alone. */
  readonly onReload: (keep: boolean) => void;
  readonly onImage: (note?: string) => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('categories.page');
  const tf = useTranslations('categories');
  const call = useCategoryCall(csrfToken);
  const sentForReview = useSentForReview();
  const [local, setLocal] = useState<FieldErrors>({});
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const { category } = body;
  const reviewed = body.review?.reviewed === true;
  const locales = useMemo(
    () =>
      localesOf(
        supportedLocales,
        body.details.texts.map((entry) => entry.locale),
      ),
    [supportedLocales, body.details.texts],
  );
  const errors: FieldErrors = { ...foldErrors(call.problem?.fields ?? {}), ...local };
  const refused = Object.keys(call.problem?.fields ?? {});
  const noteOnly = refused.length > 0 && refused.every((path) => path === 'note');

  function showFirst(paths: readonly string[]): void {
    const first = paths[0];
    const locale = first?.startsWith('texts.') ? first.split('.')[1] : undefined;
    if (locale !== undefined) onActive(locale);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (readOnly || !dirty) return;
    const found = checkForm(form, body.requiredLocales);
    setLocal(found);
    if (Object.keys(found).length > 0) {
      showFirst(Object.keys(found));
      return;
    }
    const sentNote = reviewed ? trimmedNote(note) : null;
    if (reviewed && sentNote === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    const answer = await call.run<WriteWrap>('PATCH', `${API_CATEGORIES}/${category.id}`, {
      version: category.version,
      ...editBody(form),
      ...(sentNote === null ? {} : { note: sentNote }),
    });
    if (answer.ok) {
      sentForReview(answer.body);
      setNote('');
      onSaved();
    } else if (answer.problem !== null) {
      if (answer.problem.fields['note'] !== undefined) setNoteError('rejected');
      showFirst(Object.keys(answer.problem.fields));
    }
  }

  function discard() {
    setLocal({});
    setNote('');
    setNoteError(null);
    call.clear();
    onForm(saved);
  }

  const problem = call.problem;
  const count = (n: number) => (body.complete || n === 0 ? String(n) : tf('at-least', { n }));
  const namedLocales = category.names.length;
  const hidden = category.status === 'hidden';
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => void submit(event)}
      noValidate
      aria-label={t('page-name')}
    >
      {body.missingLocales.length > 0 ? (
        <Banner tone="attention">
          {t('missing-locales', { locales: listText(body.missingLocales, pageLocale) })}
        </Banner>
      ) : null}
      <CategoryProblemBanner problem={noteOnly ? null : problem} />
      {problem?.reload === true ? (
        <div>
          <Button variant="secondary" onClick={() => onReload(true)}>
            {t('read-again')}
          </Button>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t('name-and-description')}>
            <ContentFields
              form={form}
              saved={saved}
              onChange={onForm}
              errors={errors}
              supported={locales}
              required={body.requiredLocales}
              active={active}
              onActive={onActive}
              readOnly={readOnly}
              {...(hidden ? { menuNote: t('menu-hidden-note') } : {})}
            />
          </Card>
          <Card title={t('search-engines')}>
            <SeoFields
              form={form}
              saved={saved}
              onChange={onForm}
              errors={errors}
              slug={category.slug}
              defaultLocale={body.requiredLocales[0] ?? active}
              readOnly={readOnly}
              urlRow={
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-col">
                    <span className="text-sm text-fg-muted">{tf('form.slug')}</span>
                    <code dir="ltr" className="break-all">
                      /c/{category.slug}
                    </code>
                  </div>
                  {readOnly ? null : (
                    <Button variant="secondary" onClick={onChangeSlug}>
                      {t('change-slug')}
                    </Button>
                  )}
                </div>
              }
            />
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CategoryImageSection
              body={body}
              canEdit={canEdit}
              csrfToken={csrfToken}
              onChanged={onImage}
            />
          </Card>
          <Card title={t('at-a-glance')}>
            <dl className="m-0 flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-fg-muted">{t('glance-products')}</dt>
                <dd className="m-0">{count(category.counts.liveProducts)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-fg-muted">{t('glance-offers')}</dt>
                <dd className="m-0">{count(category.counts.offers)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-fg-muted">{t('glance-languages')}</dt>
                <dd className="m-0">
                  {t('glance-languages-value', {
                    named: namedLocales,
                    total: supportedLocales.length,
                  })}
                </dd>
              </div>
            </dl>
          </Card>
        </div>
      </div>
      {reviewed && dirty && !readOnly ? (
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
      {readOnly ? null : <FormSaveBar dirty={dirty} saving={call.pending} onDiscard={discard} />}
    </form>
  );
}
