'use client';

import {
  Badge,
  Banner,
  Button,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingsSection,
  useSettingField,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRef, type ReactNode } from 'react';
import { CertificateFiles, FilesError, type FilesProps } from './documents-card.tsx';
import {
  answerOf,
  answerPath,
  choiceLabel,
  filesOf,
  isAnswered,
  OLD_FILES_FIELD,
  requirementTitle,
  type AnswerValues,
} from './requirements.ts';
import {
  ANSWER_TEXT_MAX,
  certificateRequirementsPath,
  marketText,
  type CertificateAnswer,
  type CertificateDocument,
  type CertificateRequirement,
  type CertificateRequirementsState,
} from './types.ts';
import { mediaList } from './upload.ts';

// The requirements of the type inside the certificate form (certificate structure PR 1.5, mock 8):
// one row per requirement, in the Market's words and order, answered by its kind.

/** From this many choices a list to pick from is shorter to read than radio buttons. */
const SELECT_FROM = 6;

/** The id of a field's row on the form: what an error summary and the review page link to. */
export const certificateFieldId = (field: string): string => `certificate-${field}`;

/** What the file fields share; each adds its own files and place. */
export type SharedFilesProps = Omit<
  FilesProps,
  'documents' | 'otherFiles' | 'onBusyChange' | 'onDocumentsChange'
>;

interface FileHandlers {
  readonly onBusyChange: (place: string, busy: boolean) => void;
  readonly onDocumentsChange: (place: string, documents: readonly CertificateDocument[]) => void;
}

export function RequirementsSection({
  items,
  changes,
  values,
  saved,
  editable,
  errorOf,
  onAnswer,
  documents,
  files,
  handlers,
}: {
  readonly items: readonly CertificateRequirement[];
  /** The requirements that are new or changed since the draft was saved, by key. */
  readonly changes: ReadonlyMap<string, string>;
  readonly values: AnswerValues;
  readonly saved: AnswerValues;
  readonly editable: boolean;
  readonly errorOf: (field: string) => string | undefined;
  readonly onAnswer: (key: string, value: CertificateAnswer) => void;
  /** Every file of the certificate, as it is now. */
  readonly documents: readonly CertificateDocument[];
  readonly files: SharedFilesProps;
  readonly handlers: FileHandlers;
}) {
  const t = useTranslations();
  return (
    <SettingsSection title={t('certification.form.requirements.title')}>
      {items.map((item) =>
        item.kind === 'file' ? (
          <FileRequirement
            key={item.key}
            item={item}
            change={changes.get(item.key)}
            error={errorOf(answerPath(item.key))}
            documents={documents}
            files={files}
            handlers={handlers}
          />
        ) : (
          <AnswerRow
            key={item.key}
            item={item}
            change={changes.get(item.key)}
            value={answerOf(values, item)}
            answered={isAnswered(values, item)}
            changed={answerOf(values, item) !== answerOf(saved, item)}
            editable={editable}
            error={errorOf(answerPath(item.key))}
            onAnswer={(value) => onAnswer(item.key, value)}
          />
        ),
      )}
    </SettingsSection>
  );
}

function ChangeBadge({ change }: { readonly change: string | undefined }) {
  const t = useTranslations();
  if (change === undefined) return null;
  return (
    <Badge tone="attention">
      {t(
        change === 'added'
          ? 'certification.form.requirements.new'
          : 'certification.form.requirements.changed',
      )}
    </Badge>
  );
}

/** The Market's help under a title, after the "New" or "Changed" mark. */
function helpNode(
  item: CertificateRequirement,
  change: string | undefined,
  locale: string,
): ReactNode {
  const found = marketText(item.locales, locale);
  const help = found?.text.help ?? '';
  if (help.trim() === '' && change === undefined) return undefined;
  return (
    <>
      <ChangeBadge change={change} />
      {help.trim() === '' ? null : (
        <span
          lang={found?.locale}
          dir="auto"
          className={`block whitespace-pre-line wrap-anywhere ${change === undefined ? '' : 'mt-1'}`}
        >
          {help}
        </span>
      )}
    </>
  );
}

function AnswerRow({
  item,
  change,
  value,
  answered,
  changed,
  editable,
  error,
  onAnswer,
}: {
  readonly item: CertificateRequirement;
  readonly change: string | undefined;
  readonly value: CertificateAnswer;
  readonly answered: boolean;
  readonly changed: boolean;
  readonly editable: boolean;
  readonly error: string | undefined;
  readonly onAnswer: (value: CertificateAnswer) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const title = requirementTitle(item, locale);
  const text = typeof value === 'string' ? value : '';
  const radios = item.kind === 'choice' && item.choices.length < SELECT_FROM;
  return (
    <SettingRow
      id={certificateFieldId(answerPath(item.key))}
      label={title.text}
      labelLang={title.locale}
      optionalLabel={t(
        item.required
          ? 'certification.form.requirements.required'
          : 'certification.form.requirements.optional',
      )}
      help={helpNode(item, change, locale)}
      error={error}
      changed={changed}
      disabled={!editable}
      group={radios}
    >
      {item.kind === 'confirmation' ? (
        <Confirmation checked={value === true} onAnswer={onAnswer} />
      ) : radios ? (
        <Choices
          item={item}
          value={text}
          clearable={!item.required && answered && editable}
          onAnswer={onAnswer}
        />
      ) : item.kind === 'choice' ? (
        <SettingSelect
          value={text}
          placeholder={t('certification.form.requirements.choose')}
          options={item.choices.map((choice) => ({
            value: choice.key,
            label: choiceLabel(item, choice.key, locale).text,
          }))}
          onChange={(event) => onAnswer(event.target.value)}
        />
      ) : item.kind === 'date' ? (
        <SettingInput type="date" value={text} onChange={(event) => onAnswer(event.target.value)} />
      ) : (
        <SettingInput
          dir="auto"
          autoComplete="off"
          maxLength={ANSWER_TEXT_MAX}
          value={text}
          onChange={(event) => onAnswer(event.target.value)}
        />
      )}
    </SettingRow>
  );
}

/** What the seller confirms before Submit: a confirmation, not an on/off state, so a checkbox. */
function Confirmation({
  checked,
  onAnswer,
}: {
  readonly checked: boolean;
  readonly onAnswer: (checked: boolean) => void;
}) {
  const t = useTranslations();
  const field = useSettingField();
  return (
    // The row's label names the box; this one makes its words part of the target.
    <label
      className={`flex min-h-(--mp-size-control-sm) items-center gap-2 text-sm max-lg:min-h-11 ${
        field.disabled ? 'cursor-not-allowed text-fg-muted' : 'cursor-pointer text-fg'
      }`}
    >
      <input
        id={field.id}
        type="checkbox"
        aria-describedby={field.describedBy}
        disabled={field.disabled}
        checked={checked}
        onChange={(event) => onAnswer(event.target.checked)}
        className={`size-5 shrink-0 rounded-sm accent-accent disabled:cursor-not-allowed disabled:outline-1 disabled:outline-line-control ${
          field.changed ? 'outline-2 outline-offset-2 outline-attention-solid' : ''
        }`}
      />
      <span aria-hidden="true">{t('certification.form.requirements.confirm')}</span>
    </label>
  );
}

/** A few choices as radio buttons; the row names the group. An optional one can be cleared. */
function Choices({
  item,
  value,
  clearable,
  onAnswer,
}: {
  readonly item: CertificateRequirement;
  readonly value: string;
  readonly clearable: boolean;
  readonly onAnswer: (value: string) => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const field = useSettingField();
  const first = useRef<HTMLInputElement>(null);
  return (
    <div
      className={`flex flex-col items-start gap-x-6 rounded-md sm:flex-row sm:flex-wrap ${
        field.changed ? 'outline-2 outline-offset-4 outline-attention-border' : ''
      }`}
    >
      {item.choices.map((choice, index) => {
        const label = choiceLabel(item, choice.key, locale);
        return (
          <label
            key={choice.key}
            className={`flex min-h-(--mp-size-control-sm) items-center gap-2 text-sm max-lg:min-h-11 ${
              field.disabled ? 'cursor-not-allowed text-fg-muted' : 'cursor-pointer text-fg'
            }`}
          >
            <input
              ref={index === 0 ? first : undefined}
              // The first choice carries the row's id: a link to the field lands on it.
              id={index === 0 ? field.id : undefined}
              type="radio"
              name={field.id}
              value={choice.key}
              checked={value === choice.key}
              disabled={field.disabled}
              className="size-5 shrink-0 accent-accent disabled:cursor-not-allowed"
              onChange={() => onAnswer(choice.key)}
            />
            <bdi lang={label.locale} className="wrap-anywhere">
              {label.text}
            </bdi>
          </label>
        );
      })}
      {clearable ? (
        <span className="flex min-h-(--mp-size-control-sm) items-center max-lg:min-h-11">
          <Button
            type="button"
            variant="link"
            aria-label={t('certification.form.requirements.clear-named', {
              title: requirementTitle(item, locale).text,
            })}
            onClick={() => {
              onAnswer('');
              // The button leaves with the answer: focus stays in the group.
              first.current?.focus();
            }}
          >
            {t('certification.form.requirements.clear')}
          </Button>
        </span>
      ) : null}
    </div>
  );
}

function FileRequirement({
  item,
  change,
  error,
  documents,
  files,
  handlers,
}: {
  readonly item: CertificateRequirement;
  readonly change: string | undefined;
  readonly error: string | undefined;
  readonly documents: readonly CertificateDocument[];
  readonly files: SharedFilesProps;
  readonly handlers: FileHandlers;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const title = requirementTitle(item, locale);
  const own = filesOf(documents, item.key);
  const { limits } = files;
  const max = limits?.maxFilesPerRequirement ?? limits?.maxFiles;
  return (
    <FileField
      field={answerPath(item.key)}
      title={
        <>
          <bdi lang={title.locale}>{title.text}</bdi>{' '}
          <span className="font-normal text-fg-muted">
            (
            {t(
              item.required
                ? 'certification.form.requirements.required'
                : 'certification.form.requirements.optional',
            )}
            )
          </span>
        </>
      }
      help={
        <>
          {helpNode(item, change, locale)}
          {limits === undefined || max === undefined ? null : (
            <span className="block">
              {t('certification.form.requirements.files', {
                kinds: mediaList(limits.mediaTypes, locale),
                count: max,
              })}
            </span>
          )}
        </>
      }
      error={error}
      emptyText={t('certification.form.requirements.no-files')}
      requirementKey={item.key}
      own={own}
      otherFiles={documents.length - own.length}
      files={files}
      handlers={handlers}
    />
  );
}

/** The files of requirements that are no longer asked: the seller takes them off (never dropped in silence). */
export function OldFilesSection({
  own,
  error,
  files,
  handlers,
}: {
  readonly own: readonly CertificateDocument[];
  readonly error: string | undefined;
  readonly files: SharedFilesProps;
  readonly handlers: FileHandlers;
}) {
  const t = useTranslations();
  return (
    <SettingsSection title={t('certification.form.old-files.title')}>
      <FileField
        field={OLD_FILES_FIELD}
        title={null}
        help={t('certification.form.old-files.help')}
        error={error}
        emptyText={t('certification.form.old-files.empty')}
        requirementKey={null}
        addable={false}
        own={own}
        otherFiles={0}
        files={files}
        handlers={handlers}
      />
    </SettingsSection>
  );
}

function FileField({
  field,
  title,
  help,
  error,
  emptyText,
  requirementKey,
  addable = true,
  own,
  otherFiles,
  files,
  handlers,
}: {
  readonly field: string;
  readonly title: ReactNode;
  readonly help: ReactNode;
  readonly error: string | undefined;
  readonly emptyText: string;
  readonly requirementKey: string | null;
  readonly addable?: boolean;
  readonly own: readonly CertificateDocument[];
  readonly otherFiles: number;
  readonly files: SharedFilesProps;
  readonly handlers: FileHandlers;
}) {
  const id = certificateFieldId(field);
  const labelId = `${id}-label`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const described = [
    title === null ? null : labelId,
    helpId,
    error === undefined ? null : errorId,
  ].filter((part): part is string => part !== null);
  return (
    <div
      id={id}
      tabIndex={-1}
      role="group"
      aria-labelledby={title === null ? helpId : labelId}
      className="flex flex-col gap-3 border-b border-line-row px-5 py-4 last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        {title === null ? null : (
          <p id={labelId} className="text-sm font-medium text-fg wrap-anywhere">
            {title}
          </p>
        )}
        <p id={helpId} className="text-sm text-fg-muted">
          {help}
        </p>
      </div>
      {error === undefined ? null : <FilesError id={errorId} text={error} />}
      <CertificateFiles
        {...files}
        documents={own}
        otherFiles={otherFiles}
        fieldId={id}
        requirementKey={requirementKey}
        addable={addable}
        describedBy={described.join(' ')}
        emptyText={emptyText}
        onBusyChange={(busy) => handlers.onBusyChange(field, busy)}
        onDocumentsChange={(next) => handlers.onDocumentsChange(field, next)}
      />
    </div>
  );
}

/**
 * "The requirements have changed" (design section 4): what is new since the draft was saved, each
 * a link to its field. Saving the draft, which Review does too, is what lets it be submitted.
 */
export function RequirementsChangedBanner({
  state,
  typeCode,
}: {
  readonly state: CertificateRequirementsState;
  readonly typeCode: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const listed = state.items.filter((item) =>
    state.changes.some((change) => change.key === item.key),
  );
  const removed = state.changes.filter((change) => change.change === 'removed').length;
  return (
    <Banner tone="attention" title={t('certification.form.requirements-changed.title')}>
      {listed.length === 0 ? null : (
        <>
          <p>{t('certification.form.requirements-changed.items', { count: listed.length })}</p>
          <ul className="mt-1 list-disc ps-5">
            {listed.map((item) => {
              const title = requirementTitle(item, locale);
              const id = certificateFieldId(answerPath(item.key));
              return (
                <li key={item.key}>
                  <a
                    href={`#${id}`}
                    lang={title.locale}
                    className="font-medium underline underline-offset-2 wrap-anywhere"
                    onClick={(event) => {
                      const field = document.getElementById(id);
                      if (field === null) return;
                      event.preventDefault();
                      field.focus();
                    }}
                  >
                    {title.text}
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {removed === 0 ? null : (
        <p>{t('certification.form.requirements-changed.removed', { count: removed })}</p>
      )}
      {state.changes.length > 0 ? null : (
        <p>{t('certification.form.requirements-changed.other')}</p>
      )}
      <p className="mt-2">
        <Link
          href={certificateRequirementsPath(typeCode)}
          className="font-medium underline underline-offset-2"
        >
          {t('certification.form.requirements-changed.read')}
        </Link>
      </p>
    </Banner>
  );
}
