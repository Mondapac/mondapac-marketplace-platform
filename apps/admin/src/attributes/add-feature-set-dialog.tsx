'use client';

import { Banner, Button, Dialog, RadioGroup, SearchSelect, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import {
  ApprovalNotice,
  ReviewNoteField,
  isNoteFailure,
  trimmedNote,
  useAlreadyPending,
  useApprovalAction,
  useSentForApproval,
} from '../shared/review-note.tsx';
import { CODE_PATTERN, NAME_MAX, fieldKey, suggestCode, type FieldErrors } from './editor.ts';
import { newSetGroups } from './feature-set-editor-model.ts';
import {
  API_FEATURE_SETS,
  directionOf,
  languageName,
  type FeatureSetCreated,
  type FeatureSetDetail,
  type MarketLocales,
} from './types.ts';
import { listText } from '../shared/intl.ts';

/** A set the new one can start from. */
export interface FeatureSetSource {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

type Start = 'scratch' | 'copy';
type SourceLoad =
  | { readonly state: 'none' | 'loading' | 'failed' }
  | { readonly state: 'ready'; readonly detail: FeatureSetDetail };

/** The key under `attributes.feature-sets.add.error` for a refused create. */
function errorKey({ code, status, details }: ApiFailure): string {
  if (details?.fields?.some((field) => field.code === 'too-large-for-review') === true) {
    return 'too-large';
  }
  if (code === 'access.denied') return 'denied';
  if (code === 'validation.failed' || code === 'attribute.claim-word') return 'invalid';
  if (code === 'attribute.locale-uncheckable') return 'invalid';
  if (code.startsWith('feature-set.') || code.startsWith('attribute-family.')) return 'refused';
  return status === 0 || status >= 500 ? 'unavailable' : 'unknown';
}

/**
 * Add an attribute set: a name in the Market's default language, an optional code, and what it
 * starts from: only the core group, or the groups, order and requirements of another set. Groups
 * and attributes are then changed in the set's editor. A set cannot be deleted, so where the
 * Market reviews the catalogue the create waits for another admin's approval and needs a note.
 */
export function AddFeatureSetDialog({
  locales,
  sources,
  reviewed,
  csrfToken,
  onClose,
  onCreated,
}: {
  readonly locales: MarketLocales;
  /** The active sets, which a new one can copy. */
  readonly sources: readonly FeatureSetSource[];
  readonly reviewed: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onCreated: (code: string) => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('attributes.feature-sets.add');
  const te = useTranslations('attributes.editor');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [start, setStart] = useState<Start>('scratch');
  const [source, setSource] = useState<FeatureSetSource | null>(null);
  const [load, setLoad] = useState<SourceLoad>({ state: 'none' });
  const [attempt, setAttempt] = useState(0);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const sentForApproval = useSentForApproval();
  const alreadyPending = useAlreadyPending();
  const approvalAction = useApprovalAction();
  useFocusFirstInvalid(formRef, errors);

  const locale = locales.default;
  const sourceId = start === 'copy' ? (source?.id ?? null) : null;
  useEffect(() => {
    if (sourceId === null) {
      setLoad({ state: 'none' });
      return;
    }
    let live = true;
    setLoad({ state: 'loading' });
    void callApi<FeatureSetDetail>(
      'GET',
      `${API_FEATURE_SETS}/${encodeURIComponent(sourceId)}`,
    ).then((result) => {
      if (!live) return;
      if (result.ok) setLoad({ state: 'ready', detail: result.body });
      else if (result.failure.status === 401) window.location.assign('/session-ended');
      else setLoad({ state: 'failed' });
    });
    return () => {
      live = false;
    };
  }, [sourceId, attempt]);

  const copied =
    load.state === 'ready' ? newSetGroups(load.detail, locale, t('core-name'), pageLocale) : null;
  const message = (path: string) => {
    const reason = errors[path];
    if (reason === undefined) return undefined;
    return path === 'code' && reason === 'taken'
      ? t('code-taken')
      : te(`field.${fieldKey(reason)}`);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    const typedName = name.trim();
    const typedCode = code.trim();
    const found: Record<string, string> = {};
    if (typedName === '') found[`names.${locale}`] = 'required';
    if (typedCode !== '' && !CODE_PATTERN.test(typedCode)) found['code'] = 'format';
    // A name with no Latin letters gives no code, so one has to be typed.
    if (typedCode === '' && typedName !== '' && suggestCode(typedName) === '') {
      found['code'] = 'required';
    }
    if (start === 'copy' && source === null) found['source'] = 'required';
    const sentNote = reviewed ? trimmedNote(note) : null;
    const noteMissing = reviewed && sentNote === null;
    // The note is last and can be out of view: named here too, so it takes the focus.
    if (noteMissing) found['note'] = 'required';
    setProblem(null);
    setErrors(found);
    setNoteError(noteMissing ? 'required' : null);
    if (Object.keys(found).length > 0) return;
    const content =
      start === 'copy' ? copied : newSetGroups(null, locale, t('core-name'), pageLocale);
    if (content === null) return;
    busy.current = true;
    setPending(true);
    const result = await callApi<FeatureSetCreated>(
      'POST',
      API_FEATURE_SETS,
      {
        names: { [locale]: typedName },
        ...(typedCode === '' ? {} : { code: typedCode }),
        groups: content.groups,
        ...(sentNote === null ? {} : { note: sentNote }),
      },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      if (sentForApproval(result.body) || result.body.featureSet === undefined) onClose();
      else onCreated(result.body.featureSet.code);
      return;
    }
    const { failure } = result;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (isNoteFailure(failure)) {
      setNoteError('rejected');
      setErrors({ note: 'rejected' });
      return;
    }
    if (failure.code === 'feature-set.code-taken') {
      setErrors({ code: 'taken' });
      return;
    }
    setErrors(
      Object.fromEntries((failure.details?.fields ?? []).map((field) => [field.path, field.code])),
    );
    setProblem(alreadyPending(failure) ?? t(`error.${errorKey(failure)}`));
  }

  const formId = 'add-feature-set-form';
  return (
    <Dialog
      open
      title={t('title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={pending}
            disabled={pending || (sourceId !== null && load.state !== 'ready')}
          >
            {approvalAction(t('create'), reviewed)}
          </Button>
        </>
      }
    >
      <form
        ref={formRef}
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        {reviewed ? <ApprovalNotice /> : null}
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        <TextField
          name="name"
          label={t('name', { language: languageName(locale, locales.supported, pageLocale) })}
          value={name}
          maxLength={NAME_MAX}
          lang={locale}
          dir={directionOf(locale)}
          error={message(`names.${locale}`)}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          name="code"
          label={t('code')}
          help={t('code-help')}
          optionalLabel={t('optional')}
          value={code}
          placeholder={suggestCode(name)}
          maxLength={64}
          error={message('code')}
          autoComplete="off"
          onChange={(event) => setCode(event.target.value)}
        />
        <RadioGroup
          legend={t('start')}
          name="start"
          value={start}
          disabled={pending}
          options={[
            { value: 'scratch', label: t('scratch'), help: t('scratch-help') },
            ...(sources.length === 0
              ? []
              : [{ value: 'copy', label: t('copy'), help: t('copy-help') }]),
          ]}
          onChange={(value) => setStart(value as Start)}
        />
        {start === 'copy' ? (
          <div className="flex flex-col gap-2">
            <SearchSelect
              label={t('source')}
              placeholder={t('source-placeholder')}
              options={sources.map((set) => ({
                value: set.id,
                label: set.name,
                ...(set.name === set.code ? {} : { description: set.code }),
              }))}
              value={source === null ? null : { value: source.id, label: source.name }}
              disabled={pending}
              error={message('source')}
              onChange={(picked) =>
                setSource(sources.find((set) => set.id === picked?.value) ?? null)
              }
            />
            <div role="status" className="flex flex-col gap-2 text-sm text-fg-muted">
              {load.state === 'loading' ? t('source-loading') : null}
              {copied === null ? null : <p>{t('copied', copied.copied)}</p>}
              {copied !== null && copied.coreAdded > 0 ? (
                <p>{t('core-added', { attributes: copied.coreAdded })}</p>
              ) : null}
              {copied !== null && copied.leftOut.length > 0 ? (
                <Banner tone="attention">
                  {t('left-out', { attributes: listText(copied.leftOut, pageLocale) })}
                </Banner>
              ) : null}
            </div>
            {load.state === 'failed' ? (
              <Banner tone="critical">
                <span className="flex flex-wrap items-center gap-3">
                  {t('source-error')}
                  <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
                    {t('retry')}
                  </Button>
                </span>
              </Banner>
            ) : null}
          </div>
        ) : null}
        {reviewed ? (
          <ReviewNoteField
            approval
            value={note}
            error={noteError ?? undefined}
            disabled={pending}
            onChange={(next) => {
              setNote(next);
              setNoteError(null);
            }}
          />
        ) : null}
      </form>
    </Dialog>
  );
}
