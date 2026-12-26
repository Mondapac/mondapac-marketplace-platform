'use client';

import {
  Badge,
  Banner,
  Button,
  IconButton,
  SaveBar,
  SearchSelect,
  type SearchSelectOption,
  SwitchRow,
  TextAreaField,
  TextField,
  useUnsavedChangesGuard,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import {
  HELP_MAX,
  NAME_MAX,
  NOTE_MAX,
  OPTIONS_MAX,
  checkForm,
  contentOf,
  fieldKey,
  formOf,
  missingLocales,
  moved,
  newValue,
  remapValueErrors,
  sentCodes,
  suggestCode,
  type EditorForm,
  type FieldErrors,
  type ValueRow,
} from './editor.ts';
import { MeasureSettings } from './measure-settings.tsx';
import { useSelectLabels } from './select-labels.ts';
import {
  API_ATTRIBUTES,
  CHOICE_TYPES,
  directionOf,
  languageName,
  type AttributeDetail,
  type AttributeWrite,
} from './types.ts';
import { useAttributeCall } from './use-attribute-call.ts';
import { ReviewNoteField, trimmedNote, useSentForReview } from '../shared/review-note.tsx';
import { listText } from '../shared/intl.ts';

/**
 * Edit an attribute (attributes A2): every save is a new revision. The texts are edited one
 * language at a time, chosen from one "Language" dropdown, with a "Missing" badge for each
 * language still incomplete. The values table shows the default language and, on request, one
 * more language next to it; a saved value is never removed, only made inactive. Once published,
 * the variant flag is fixed and Material can be turned on but not off here (clearing it needs a
 * second administrator). A save over a newer version is refused: the admin reloads.
 */
export function AttributeEditForm({
  detail,
  csrfToken,
  onCancel,
  onSaved,
  onReload,
  initialErrors,
}: {
  readonly detail: AttributeDetail;
  readonly csrfToken: string;
  readonly onCancel: () => void;
  readonly onSaved: (write: AttributeWrite) => void;
  readonly onReload: () => void;
  /** Field refusals to show on opening (a claim word found on publish). */
  readonly initialErrors?: FieldErrors;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('attributes.editor');
  const tr = useTranslations();
  const removal = useConfirmRemove();
  const selectLabels = useSelectLabels();
  const { locales, dataType } = detail;
  const [form, setForm] = useState<EditorForm>(() => formOf(detail));
  const [errors, setErrors] = useState<FieldErrors>(initialErrors ?? {});
  const [locale, setLocale] = useState(
    () => textErrorLocale(initialErrors ?? {}) ?? locales.default,
  );
  const [second, setSecond] = useState(
    () => labelErrorLocale(initialErrors ?? {}, locales.default) ?? '',
  );
  const [announcement, setAnnouncement] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  // Focus goes to the first invalid field on opening and after each save attempt only: clearing
  // an error while typing, or moving a value, keeps focus where the admin is.
  const [attempt, setAttempt] = useState<FieldErrors>(initialErrors ?? {});
  useFocusFirstInvalid(formRef, attempt);
  const call = useAttributeCall(csrfToken);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();
  // The note is asked only where the view says a save is reviewed (area catalogue).
  const reviewed = detail.review?.reviewed === true;
  const published = detail.status !== 'draft';
  const choice = CHOICE_TYPES.has(dataType);
  const nameOf = (tag: string) => languageName(tag, locales.supported, pageLocale);
  const defaultLanguage = nameOf(locales.default);
  const language = nameOf(locale);
  const missing = missingLocales(form, dataType, locales.supported);

  const msg = (path: string) => {
    const reason = errors[path];
    return reason === undefined ? undefined : t(`field.${fieldKey(reason)}`);
  };
  const clearError = (path: string) =>
    setErrors((current) => {
      if (current[path] === undefined) return current;
      const rest = { ...current };
      delete rest[path];
      return rest;
    });
  const patch = (next: Partial<EditorForm>) => setForm((current) => ({ ...current, ...next }));
  const setText = (key: 'names' | 'helpText', tag: string, text: string) => {
    setForm((current) => ({ ...current, [key]: { ...current[key], [tag]: text } }));
    clearError(`${key}.${tag}`);
  };
  const setValue = (index: number, next: Partial<ValueRow>) =>
    setForm((current) => ({
      ...current,
      values: current.values.map((row, at) => (at === index ? { ...row, ...next } : row)),
    }));
  const setLabel = (index: number, tag: string, text: string) => {
    setForm((current) => ({
      ...current,
      values: current.values.map((row, at) =>
        at === index ? { ...row, labels: { ...row.labels, [tag]: text } } : row,
      ),
    }));
    clearError(`options[${index}].labels.${tag}`);
  };

  const errorLocales = localesWithErrors(errors);
  const languageOptions: readonly SearchSelectOption[] = locales.supported.map((tag) => ({
    value: tag,
    label: nameOf(tag),
    description: errorLocales.includes(tag)
      ? t('has-error')
      : missing.includes(tag)
        ? t('missing-short')
        : tag,
  }));

  /** Shows the languages where the refused fields are: the text language and the value column. */
  const reveal = (found: FieldErrors) => {
    const text = textErrorLocale(found);
    if (text !== null) setLocale(text);
    const label = labelErrorLocale(found, locales.default);
    if (label !== null) setSecond(label);
  };

  /** Moves a value and keeps focus on the moved value's button, announcing its new place. */
  const move = (index: number, to: number, key: string, direction: 'up' | 'down') => {
    patch({ values: moved(form.values, index, to) });
    setErrors((current) =>
      remapValueErrors(
        current,
        moved(
          form.values.map((_, at) => at),
          index,
          to,
        ),
      ),
    );
    setAnnouncement(t('values.moved', { number: to + 1 }));
    requestAnimationFrame(() => {
      const root = formRef.current;
      const own = root?.querySelector<HTMLButtonElement>(
        `[data-row="${key}"][data-move="${direction}"]`,
      );
      const target =
        own !== null && own !== undefined && !own.disabled
          ? own
          : root?.querySelector<HTMLButtonElement>(
              `[data-row="${key}"][data-move="${direction === 'up' ? 'down' : 'up'}"]`,
            );
      target?.focus();
    });
  };
  /** Removes a new value; focus goes to the value now in its place, or to "Add value". */
  const remove = (index: number) => {
    const next = form.values[index + 1];
    patch({ values: form.values.filter((_, at) => at !== index) });
    setErrors((current) =>
      remapValueErrors(
        current,
        form.values.map((_, at) => at).filter((at) => at !== index),
      ),
    );
    setAnnouncement(t('values.removed'));
    requestAnimationFrame(() => {
      const root = formRef.current;
      const field =
        next === undefined
          ? null
          : root?.querySelector<HTMLInputElement>(
              `input[name="value-${next.key}-${locales.default}"]`,
            );
      (field ?? root?.querySelector<HTMLButtonElement>('[data-add-value]'))?.focus();
    });
  };
  const secondOptions: readonly SearchSelectOption[] = locales.supported
    .filter((tag) => tag !== locales.default)
    .map((tag) => ({ value: tag, label: nameOf(tag) }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = checkForm(form, dataType, locales.default);
    setErrors(found);
    setAttempt(found);
    if (Object.keys(found).length > 0) {
      reveal(found);
      return;
    }
    const sentNote = reviewed ? trimmedNote(note) : null;
    if (reviewed && sentNote === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    const answer = await call.run<AttributeWrite>(
      'PUT',
      `${API_ATTRIBUTES}/${encodeURIComponent(detail.id)}`,
      {
        version: detail.version,
        ...contentOf(form, dataType, locales.default),
        ...(sentNote === null ? {} : { note: sentNote }),
      },
      sentCodes(form.values, locales.default),
    );
    if (!answer.ok) {
      if (answer.problem !== null) {
        // The note has its own field: its refusal is shown there, not among the content fields.
        const { note: refusedNote, ...contentFields } = answer.problem.fields;
        if (refusedNote !== undefined) setNoteError('rejected');
        setErrors(contentFields);
        setAttempt(contentFields);
        reveal(contentFields);
      }
      return;
    }
    sentForReview(answer.body);
    onSaved(answer.body);
  }

  const formId = 'attribute-edit-form';
  const problem = call.problem;
  // A refusal with no field (a newer version, the server unreachable) is read from its banner.
  useEffect(() => {
    if (problem === null || Object.keys(problem.fields).length > 0) return;
    formRef.current?.querySelector<HTMLElement>('[data-form-problem]')?.focus();
  }, [problem]);
  const hasErrors = Object.keys(errors).length > 0;
  const base = useMemo(() => formOf(detail), [detail]);
  const saved = useMemo(() => JSON.stringify(base), [base]);
  const dirty = JSON.stringify(form) !== saved;
  // Leaving with an unsaved attribute asks first (the dialog the settings pages use).
  const guard = useUnsavedChangesGuard(
    dirty,
    {
      title: tr('settings.leave.title'),
      message: (info) => tr('settings.leave.message', { count: info.count, page: info.page }),
      stay: tr('settings.leave.stay'),
      leave: tr('settings.leave.leave'),
    },
    { count: 1, page: t('label') },
  );

  function discard() {
    setForm(formOf(detail));
    call.clear();
    setErrors({});
    setNote('');
    setNoteError(null);
  }

  return (
    <form
      ref={formRef}
      id={formId}
      aria-label={t('label')}
      className="flex flex-col gap-5"
      onSubmit={(event) => void submit(event)}
      noValidate
    >
      {removal.dialog}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {problem === null ? null : (
        <Banner tone="critical">
          <span className="flex flex-col items-start gap-2">
            <span data-form-problem tabIndex={-1}>
              {t(`error.${problem.key}`)}
              {errorLocales.length > 0
                ? ` ${t('check-languages', { languages: listText(errorLocales.map(nameOf), pageLocale) })}`
                : ''}
            </span>
            {problem.reload ? (
              <Button variant="secondary" onClick={onReload}>
                {t('reload')}
              </Button>
            ) : null}
          </span>
        </Banner>
      )}
      {hasErrors && problem === null ? (
        <Banner tone="critical">
          {errorLocales.length > 0
            ? t('check-languages', { languages: listText(errorLocales.map(nameOf), pageLocale) })
            : t('fix-fields')}
        </Banner>
      ) : null}

      <section aria-labelledby="editor-text" className="flex flex-col gap-3">
        <h3 id="editor-text" className="font-semibold text-fg">
          {t('text')}
        </h3>
        <div className="max-w-xs">
          <SearchSelect
            label={t('language')}
            options={languageOptions}
            value={languageOptions.find((option) => option.value === locale) ?? null}
            labels={selectLabels}
            onChange={(option) => setLocale(option?.value ?? locales.default)}
          />
        </div>
        {missing.length > 0 ? (
          <span className="flex flex-wrap gap-2">
            {missing.map((tag) => (
              <Badge key={tag} tone="attention">
                {t('missing', { language: nameOf(tag) })}
              </Badge>
            ))}
          </span>
        ) : null}
        <TextField
          key={`name-${locale}`}
          name={`name-${locale}`}
          label={t('name', { language })}
          help={locale === locales.default ? t('name-required', { language }) : undefined}
          value={form.names[locale] ?? ''}
          maxLength={NAME_MAX}
          lang={locale}
          dir={directionOf(locale)}
          error={msg(`names.${locale}`)}
          autoComplete="off"
          onChange={(event) => setText('names', locale, event.target.value)}
        />
        <TextAreaField
          key={`help-${locale}`}
          name={`help-${locale}`}
          label={t('help-text', { language })}
          help={t('help-text-help')}
          optionalLabel={t('optional')}
          rows={2}
          value={form.helpText[locale] ?? ''}
          maxLength={HELP_MAX}
          lang={locale}
          dir={directionOf(locale)}
          error={msg(`helpText.${locale}`)}
          onChange={(event) => setText('helpText', locale, event.target.value)}
        />
      </section>

      {choice ? (
        <section aria-labelledby="editor-values" className="flex flex-col gap-3">
          <h3 id="editor-values" className="font-semibold text-fg">
            {t('values.title')}
          </h3>
          <p className="text-sm text-fg-muted">{t('values.help')}</p>
          {secondOptions.length > 0 ? (
            <div className="max-w-xs">
              <SearchSelect
                label={t('values.second', { language: defaultLanguage })}
                placeholder={t('values.second-none')}
                options={secondOptions}
                value={secondOptions.find((option) => option.value === second) ?? null}
                labels={selectLabels}
                clearLabel={t('values.second-clear')}
                onChange={(option) => setSecond(option?.value ?? '')}
              />
            </div>
          ) : null}
          {msg('options') === undefined ? null : (
            <p id="editor-values-error" role="alert" className="text-sm text-critical-fg">
              {msg('options')}
            </p>
          )}
          <ul
            aria-label={t('values.title')}
            aria-describedby={msg('options') === undefined ? undefined : 'editor-values-error'}
            className="divide-y divide-line rounded-md border border-line"
          >
            {form.values.map((row, index) => (
              <li key={row.key} className="flex flex-col gap-3 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm wrap-anywhere text-fg-muted">
                    {row.saved ? t('values.code', { code: row.code }) : t('values.new')}
                  </span>
                  <span className="flex items-center gap-1">
                    <IconButton
                      icon="chevron-up"
                      label={t('values.up', { number: index + 1 })}
                      data-row={row.key}
                      data-move="up"
                      disabled={index === 0}
                      onClick={() => move(index, index - 1, row.key, 'up')}
                    />
                    <IconButton
                      icon="chevron-down"
                      label={t('values.down', { number: index + 1 })}
                      data-row={row.key}
                      data-move="down"
                      disabled={index === form.values.length - 1}
                      onClick={() => move(index, index + 1, row.key, 'down')}
                    />
                    {row.saved ? null : (
                      <Button
                        variant="secondary"
                        aria-label={t('values.remove-one', { number: index + 1 })}
                        onClick={() =>
                          removal.ask({
                            what:
                              (row.labels[locales.default] ?? '').trim() === ''
                                ? { thing: 'value' }
                                : { name: (row.labels[locales.default] ?? '').trim() },
                            effect: 'save',
                            onConfirm: () => remove(index),
                          })
                        }
                      >
                        {t('values.remove')}
                      </Button>
                    )}
                  </span>
                </div>
                <div className={second === '' ? '' : 'grid gap-3 sm:grid-cols-2'}>
                  <TextField
                    name={`value-${row.key}-${locales.default}`}
                    label={t('values.label', { number: index + 1, language: defaultLanguage })}
                    value={row.labels[locales.default] ?? ''}
                    maxLength={NAME_MAX}
                    lang={locales.default}
                    dir={directionOf(locales.default)}
                    error={
                      msg(`options[${index}].labels.${locales.default}`) ??
                      (row.saved ? msg(`options[${index}].code`) : undefined) ??
                      msg(`options[${index}]`)
                    }
                    autoComplete="off"
                    onChange={(event) => setLabel(index, locales.default, event.target.value)}
                  />
                  {second === '' ? null : (
                    <TextField
                      name={`value-${row.key}-${second}`}
                      label={t('values.label', { number: index + 1, language: nameOf(second) })}
                      value={row.labels[second] ?? ''}
                      maxLength={NAME_MAX}
                      lang={second}
                      dir={directionOf(second)}
                      status={
                        (row.labels[second] ?? '').trim() === '' ? (
                          <Badge tone="attention">{t('values.missing')}</Badge>
                        ) : undefined
                      }
                      error={msg(`options[${index}].labels.${second}`)}
                      autoComplete="off"
                      onChange={(event) => setLabel(index, second, event.target.value)}
                    />
                  )}
                </div>
                {row.saved ? null : (
                  <TextField
                    name={`value-${row.key}-code`}
                    label={t('values.code-label', { number: index + 1 })}
                    help={t('values.code-help')}
                    optionalLabel={t('optional')}
                    value={row.code}
                    placeholder={
                      suggestCode(row.labels[locales.default] ?? '') || t('values.code-auto')
                    }
                    maxLength={64}
                    error={msg(`options[${index}].code`)}
                    autoComplete="off"
                    onChange={(event) => {
                      setValue(index, { code: event.target.value });
                      clearError(`options[${index}].code`);
                    }}
                  />
                )}
                <SwitchRow
                  label={t('values.active')}
                  help={row.saved && !row.active ? t('values.active-help') : undefined}
                  checked={row.active}
                  changed={
                    row.saved &&
                    base.values.find((was) => was.key === row.key)?.active !== row.active
                  }
                  onCheckedChange={(checked) => setValue(index, { active: checked })}
                />
              </li>
            ))}
          </ul>
          <span>
            <Button
              variant="secondary"
              data-add-value
              disabled={form.values.length >= OPTIONS_MAX}
              onClick={() => patch({ values: [...form.values, newValue()] })}
            >
              {t('values.add')}
            </Button>
          </span>
        </section>
      ) : null}

      <section aria-labelledby="editor-settings" className="flex flex-col gap-3">
        <h3 id="editor-settings" className="font-semibold text-fg">
          {t('settings.title')}
        </h3>
        {dataType === 'text' || dataType === 'long-text' ? (
          <TextField
            name="max-length"
            label={t('settings.max-length')}
            optionalLabel={t('optional')}
            inputMode="numeric"
            value={form.maxLength}
            error={msg('bounds.maxLength')}
            onChange={(event) => patch({ maxLength: event.target.value })}
          />
        ) : null}
        {dataType === 'measure' ? (
          <MeasureSettings
            form={form}
            units={detail.units}
            savedUnits={published ? (detail.bounds.measure?.units ?? []) : []}
            locked={published}
            errors={errors}
            onChange={(next) => {
              patch(next);
              clearError('bounds.measure.units');
              clearError('bounds.measure.defaultUnit');
            }}
          />
        ) : null}
        {dataType === 'integer' || dataType === 'decimal' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              name="min"
              label={t('settings.min')}
              optionalLabel={t('optional')}
              inputMode="decimal"
              value={form.min}
              error={msg('bounds.min')}
              onChange={(event) => patch({ min: event.target.value })}
            />
            <TextField
              name="max"
              label={t('settings.max')}
              optionalLabel={t('optional')}
              inputMode="decimal"
              value={form.max}
              error={msg('bounds.max')}
              onChange={(event) => patch({ max: event.target.value })}
            />
          </div>
        ) : null}
        {dataType === 'select' ? (
          <SwitchRow
            label={t('settings.variant')}
            help={published ? t('settings.variant-locked') : t('settings.variant-help')}
            checked={form.isVariantOption}
            changed={form.isVariantOption !== base.isVariantOption}
            disabled={published}
            onCheckedChange={(checked) => patch({ isVariantOption: checked })}
          />
        ) : null}
        <SwitchRow
          label={t('settings.material')}
          help={
            published && detail.material
              ? t('settings.material-locked')
              : t('settings.material-help')
          }
          checked={form.material}
          changed={form.material !== base.material}
          disabled={published && detail.material}
          onCheckedChange={(checked) => patch({ material: checked })}
        />
        <SwitchRow
          label={t('settings.show-on-product-page')}
          checked={form.showOnProductPage}
          changed={form.showOnProductPage !== base.showOnProductPage}
          onCheckedChange={(checked) => patch({ showOnProductPage: checked })}
        />
        <SwitchRow
          label={t('settings.searchable')}
          checked={form.searchable}
          changed={form.searchable !== base.searchable}
          onCheckedChange={(checked) => patch({ searchable: checked })}
        />
        <SwitchRow
          label={t('settings.can-be-filter')}
          checked={form.canBeFilter}
          changed={form.canBeFilter !== base.canBeFilter}
          onCheckedChange={(checked) => patch({ canBeFilter: checked })}
        />
        <TextField
          name="position"
          label={t('settings.position')}
          help={t('settings.position-help')}
          inputMode="numeric"
          value={form.position}
          error={msg('position')}
          onChange={(event) => patch({ position: event.target.value })}
        />
        <TextAreaField
          name="internal-note"
          label={t('settings.internal-note')}
          help={t('settings.internal-note-help')}
          optionalLabel={t('optional')}
          rows={3}
          value={form.internalNote}
          maxLength={NOTE_MAX}
          error={msg('internalNote')}
          counter={`${form.internalNote.length} / ${NOTE_MAX}`}
          onChange={(event) => patch({ internalNote: event.target.value })}
        />
      </section>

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

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={call.pending} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
      <SaveBar
        count={dirty ? 1 : 0}
        summary={tr('settings.bar.unsaved')}
        // Not every refusal clears while the admin types (a value code, a measure setting), so
        // Save stays on: each attempt checks the form again and shows what needs fixing.
        saving={call.pending}
        labels={{
          region: tr('settings.bar.region'),
          discard: tr('settings.bar.discard'),
          save: tr('settings.bar.save'),
          saving: tr('settings.bar.saving'),
        }}
        onDiscard={discard}
      />
      {guard.dialog}
    </form>
  );
}

const TEXT_PATH = /^(?:names|helpText)\.([A-Za-z0-9-]+)$/;
const LABEL_PATH = /^options\[\d+\]\.labels\.([A-Za-z0-9-]+)$/;

/** The language of the first refused name or help text, if any. */
function textErrorLocale(errors: FieldErrors): string | null {
  for (const path of Object.keys(errors)) {
    const match = TEXT_PATH.exec(path);
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
}

/** The language of the first refused value label outside the default language, if any. */
function labelErrorLocale(errors: FieldErrors, defaultLocale: string): string | null {
  for (const path of Object.keys(errors)) {
    const match = LABEL_PATH.exec(path);
    if (match?.[1] !== undefined && match[1] !== defaultLocale) return match[1];
  }
  return null;
}

/** Every language with a refused text, in the order the refusals came. */
function localesWithErrors(errors: FieldErrors): string[] {
  const out: string[] = [];
  for (const path of Object.keys(errors)) {
    const match = TEXT_PATH.exec(path) ?? LABEL_PATH.exec(path);
    if (match?.[1] !== undefined && !out.includes(match[1])) out.push(match[1]);
  }
  return out;
}
