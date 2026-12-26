'use client';

import {
  Banner,
  Button,
  Dialog,
  FormActionBar,
  Menu,
  SettingCheckbox,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingTextArea,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  SettingsViewOnlyBanner,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { DocumentsCard, WITHDRAW_QUERY } from './documents-card.tsx';
import { formatDay, formatInstantTime } from './format.ts';
import { certificateProblemOf, type CertificateProblem } from './errors.ts';
import { IssuerRequestDialog } from './issuer-request-dialog.tsx';
import {
  OldFilesSection,
  RequirementsChangedBanner,
  RequirementsSection,
  certificateFieldId,
} from './requirement-fields.tsx';
import {
  OLD_FILES_FIELD,
  answerOf,
  answerPath,
  answersBody,
  fieldOfPath,
  filesNotAsked,
  filesOf,
  itemsOf,
  missingFields,
  missingKeyOf,
  requirementTitle,
  type AnswerValues,
} from './requirements.ts';
import { formModeOf, nextStepKey } from './status.ts';
import { CertificateStatusBadge } from './status-badge.tsx';
import {
  ANSWER_TEXT_MAX,
  CERTIFICATE_NUMBER_MAX,
  CERTIFICATES_PATH,
  DECLARATION_NOTE_MAX,
  certificateReviewPath,
  typeName,
  type CertificateAnswer,
  type CertificateDecision,
  type CertificateDetail,
  type CertificateDocument,
  type CertificateDocumentLimits,
  type CertificateDraft,
  type CertificateDraftSaved,
  type CertificateRequirement,
  type CertificateSummary,
  type CertificateTypeOption,
} from './types.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

/** The draft as the form holds it: text fields as text, so an empty field is ''. */
interface Values {
  readonly issuerId: string;
  readonly certificateNumber: string;
  readonly issueDate: string;
  readonly expiryDate: string;
  readonly selfDeclared: boolean;
  readonly selfDeclarationNote: string;
}

const FIELDS = [
  'issuerId',
  'certificateNumber',
  'issueDate',
  'expiryDate',
  'selfDeclared',
  'selfDeclarationNote',
] as const;

function valuesOf(draft: CertificateDraft): Values {
  return {
    issuerId: draft.issuerId ?? '',
    certificateNumber: draft.certificateNumber ?? '',
    issueDate: draft.issueDate ?? '',
    expiryDate: draft.expiryDate ?? '',
    selfDeclared: draft.selfDeclared === true,
    selfDeclarationNote: draft.selfDeclarationNote ?? '',
  };
}

const orNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** The whole draft for the PUT: the form sends every field, a field the type does not use as null. */
export function draftBody(values: Values, type: CertificateTypeOption): CertificateDraft {
  const self = type.verificationMode === 'SELF_DECLARATION';
  return {
    issuerId: !self && type.requiresIssuerRegistry ? orNull(values.issuerId) : null,
    certificateNumber: self ? null : orNull(values.certificateNumber),
    issueDate: self ? null : orNull(values.issueDate),
    expiryDate: type.requiresExpiry ? orNull(values.expiryDate) : null,
    selfDeclared: self ? values.selfDeclared : null,
    selfDeclarationNote: self ? orNull(values.selfDeclarationNote) : null,
  };
}

/** A zone's place name ("Australia/Brisbane" reads "Brisbane"), for "{zoneName} time". */
export function zonePlace(zone: string): string {
  const place = zone.split('/').pop() ?? zone;
  return place.replace(/_/g, ' ');
}

/**
 * The certificate form (design section 7, CS3): one page with the Details and Documents cards.
 * The header holds the title, the status and Delete draft (in "More" on a phone); Save draft and
 * Review are in the bar at the end, sticky on a phone. Between the two cards are the type's own
 * requirements, when it has any. Review saves first; with something missing it stays here and
 * names each item, else it opens the review page. A file goes to the server the moment it is chosen (the Documents card).
 * Typed text lives only in the page's memory, never in browser storage; leaving with unsaved
 * changes asks first.
 */
export function CertificateForm({
  detail,
  type,
  canManage,
  zone,
  limits,
  csrfToken,
  suggestIssuer = false,
}: {
  readonly detail: CertificateDetail;
  /** The type's form settings; absent when the type is no longer open (the form is read-only). */
  readonly type: CertificateTypeOption | undefined;
  readonly canManage: boolean;
  readonly zone: string | null;
  /** The Market's file limits (certificate options); absent from an older API. */
  readonly limits?: CertificateDocumentLimits | undefined;
  readonly csrfToken: string;
  /** Open "My issuer isn't listed" at once ("Suggest an issuer" of the requirements page). */
  readonly suggestIssuer?: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const format = usePanelFormat();
  const router = useRouter();
  const [certificate, setCertificate] = useState<CertificateSummary>(detail.certificate);
  const [saved, setSaved] = useState<Values>(() => valuesOf(detail.draft));
  const [values, setValues] = useState<Values>(saved);
  const items = itemsOf(detail);
  const [savedAnswers, setSavedAnswers] = useState<AnswerValues>(
    () => detail.requirements?.answers ?? {},
  );
  const [answers, setAnswers] = useState<AnswerValues>(savedAnswers);
  /** The type revision the draft was last saved with: a submit is refused until it is the published one. */
  const [seenRevision, setSeenRevision] = useState<string | null>(null);
  /** The files by the place they are in: the certificate, a requirement, or no longer asked for. */
  const [documents, setDocuments] = useState<readonly CertificateDocument[]>(detail.documents);
  const [hadOldFiles, setHadOldFiles] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedOnce, setSavedOnce] = useState(false);
  const [problem, setProblem] = useState<CertificateProblem | null>(null);
  /** The problem is only what Review found missing: the summary counts missing items. */
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [summarySignal, setSummarySignal] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [uploadingIn, setUploadingIn] = useState<ReadonlySet<string>>(() => new Set());
  const uploading = uploadingIn.size > 0;
  const [requestOpen, setRequestOpen] = useState(
    suggestIssuer &&
      type?.requiresIssuerRegistry === true &&
      detail.certificate.status !== 'draft-issuer-not-listed',
  );
  // Asked for once: a reload, a save or a return to this page does not open the dialog again.
  useEffect(() => {
    if (suggestIssuer) window.history.replaceState(null, '', window.location.pathname);
  }, [suggestIssuer]);
  /** The answer to "Save and withdraw your submission?", while it is asked. */
  const [withdrawAsk, setWithdrawAsk] = useState<((yes: boolean) => void) | null>(null);
  const busy = useRef(false);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  /** Raised when an edit withdrew the submission and the requirements had changed meanwhile. */
  const [changedSignal, setChangedSignal] = useState(0);
  const changedBanner = useRef<HTMLDivElement>(null);
  // The message is new and at the top of a long form, away from the control just used: the focus
  // goes there, in the commit that adds it.
  useLayoutEffect(() => {
    if (changedSignal > 0) changedBanner.current?.focus();
  }, [changedSignal]);
  const cancelWithdraw = useRef<HTMLButtonElement>(null);
  const viewOnlyId = useId();

  const name = typeName(type?.names, certificate.typeCode, locale);
  const validUntil = formatDay(
    (date, options) => format.dateTime(date, options),
    certificate.validUntil ?? detail.inForce?.expiryDate ?? null,
  );
  const title = t('certification.form.page-title', { type: name });
  const self = type?.verificationMode === 'SELF_DECLARATION';
  const mode = formModeOf(certificate);
  const editable = canManage && type !== undefined && mode !== null;
  // Under review the first change withdraws the submission: it is asked for, then confirmed.
  const pending = editable && mode === 'pending';
  const changed = (field: (typeof FIELDS)[number]) => values[field] !== saved[field];
  const dirtyCount =
    FIELDS.filter(changed).length +
    items.filter((item) => answerOf(answers, item) !== answerOf(savedAnswers, item)).length;
  const dirty = editable && dirtyCount > 0;
  // What a submission under review was sent with is its own; the published one matters after it.
  const outdated =
    editable &&
    !pending &&
    detail.requirements?.changed === true &&
    seenRevision !== detail.requirements.publishedRevisionId;
  const changes: ReadonlyMap<string, string> = new Map(
    pending ? [] : (detail.requirements?.changes ?? []).map(({ key, change }) => [key, change]),
  );
  const oldFiles = pending ? [] : filesNotAsked(documents, items);
  // Once shown, the card stays until the page is left, so removing the last file keeps its place.
  if (oldFiles.length > 0 && !hadOldFiles) setHadOldFiles(true);
  const errorText = (path: string, key: string) =>
    t(key, { max: path.startsWith('answers.') ? ANSWER_TEXT_MAX : CERTIFICATE_NUMBER_MAX });
  const fieldError = (path: string) => {
    const key = problem?.fields[path];
    return key === undefined ? undefined : errorText(path, key);
  };
  /** A field that changed is no longer what the message was about. */
  const clearError = (path: string) =>
    setProblem((current) => {
      if (current === null || !(path in current.fields)) return current;
      const fields = Object.fromEntries(
        Object.entries(current.fields).filter(([field]) => field !== path),
      );
      return Object.keys(fields).length === 0 ? null : { ...current, fields };
    });
  const set = <K extends keyof Values>(field: K, value: Values[K]) => {
    setValues((current) => ({ ...current, [field]: value }));
    clearError(field);
  };
  const setAnswer = (key: string, value: CertificateAnswer) => {
    setAnswers((current) => ({ ...current, [key]: value }));
    clearError(answerPath(key));
  };

  function fail(found: CertificateProblem, missing = false) {
    setProblem({
      ...found,
      fields: Object.fromEntries(
        Object.entries(found.fields).map(([path, key]) => [fieldOfPath(path, items), key]),
      ),
    });
    setOnlyMissing(missing);
    setSummarySignal((n) => n + 1);
    if (found.then === 'reload') router.refresh();
    if (found.then === 'list') router.push(CERTIFICATES_PATH);
  }

  /** Asks "Save and withdraw your submission?"; true when the seller says yes. */
  const confirmWithdraw = useCallback(
    () => new Promise<boolean>((resolve) => setWithdrawAsk(() => resolve)),
    [],
  );

  function answerWithdraw(yes: boolean) {
    withdrawAsk?.(yes);
    setWithdrawAsk(null);
  }

  /** A file change withdrew the submission: the record's summary is read again (its new status). */
  const onWithdrawn = useCallback(async () => {
    const read = await callApi<CertificateDetail>(
      'GET',
      `certification/seller/certificates/${detail.certificate.certificateId}`,
    );
    if (read.ok) {
      setCertificate(read.body.certificate);
      setChangedSignal((n) => n + 1);
    } else router.refresh();
  }, [detail.certificate.certificateId, router]);

  /** Saves the draft; true when it is saved (or nothing changed). */
  async function save(): Promise<boolean> {
    if (busy.current || !editable || type === undefined) return false;
    // An unchanged save under review sends nothing (it would withdraw nothing either).
    if (pending && !dirty) return true;
    const withdraw = pending;
    if (withdraw && !(await confirmWithdraw())) return false;
    busy.current = true;
    setSaving(true);
    setProblem(null);
    const result = await callApi<CertificateDraftSaved>(
      'PUT',
      `certification/seller/certificates/${certificate.certificateId}${withdraw ? WITHDRAW_QUERY : ''}`,
      detail.requirements === undefined
        ? draftBody(values, type)
        : {
            ...draftBody(values, type),
            typeRevisionId: detail.requirements.publishedRevisionId,
            answers: answersBody(answers, items),
          },
      csrfToken,
    );
    busy.current = false;
    setSaving(false);
    if (result.ok) {
      const next = valuesOf(result.body.draft);
      setCertificate(result.body.certificate);
      setSaved(next);
      setValues(next);
      if (detail.requirements !== undefined) {
        const stored = result.body.answers ?? answers;
        setSavedAnswers(stored);
        setAnswers(stored);
        // Under review the form does not say what changed. This save ended that: the message shows
        // now, and only the next save, made with it on the page, counts as having seen it.
        if (withdraw) setChangedSignal((n) => n + 1);
        else setSeenRevision(detail.requirements.publishedRevisionId);
      }
      // "Draft saved" shows beside the button (a status region), so no toast repeats it.
      setSavedOnce(true);
      if (result.body.withdrawnSubmissionId !== null) {
        toast.success(t('certification.edit-warning.withdrawn'));
      }
      return true;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return false;
    }
    fail(certificateProblemOf(result.failure));
    return false;
  }

  /** What the draft still misses, as a submit would name it; an issuer being checked is not listed. */
  function missingNow(of: CertificateTypeOption): readonly string[] {
    return missingFields(of, {
      draft: draftBody(values, of),
      documents,
      requirements:
        detail.requirements === undefined ? undefined : { ...detail.requirements, answers },
    }).filter((field) => field !== 'issuerId' || certificate.status !== 'draft-issuer-not-listed');
  }

  /** Review: save what changed, name what is missing, or open the review page. */
  async function review() {
    if (busy.current || !editable || pending || uploading || type === undefined) return;
    setReviewing(true);
    // A save with the published requirements also says that the seller has seen them.
    const ok = dirty || outdated ? await save() : true;
    if (!ok) {
      setReviewing(false);
      return;
    }
    const missing = missingNow(type);
    if (missing.length > 0) {
      setReviewing(false);
      fail(
        {
          key: 'certification.error.validation',
          fields: Object.fromEntries(missing.map((field) => [field, missingKeyOf(field, items)])),
        },
        true,
      );
      return;
    }
    // Nothing is left to lose: the leave guard must not ask.
    router.push(certificateReviewPath(certificate.certificateId));
  }

  const onBusyChange = useCallback((place: string, value: boolean) => {
    setUploadingIn((current) => {
      if (current.has(place) === value) return current;
      const next = new Set(current);
      if (value) next.add(place);
      else next.delete(place);
      return next;
    });
  }, []);

  /** The files of one place as they are now; those of the other places stay. */
  function onDocumentsChange(place: string, next: readonly CertificateDocument[]) {
    setDocuments((current) => {
      const own = new Set(placeFiles(current, place, items).map((file) => file.documentId));
      return [...current.filter((file) => !own.has(file.documentId)), ...next];
    });
    clearError(place);
  }

  async function remove() {
    if (busy.current) return;
    busy.current = true;
    setDeleting(true);
    const result = await callApi<{ readonly deleted: true }>(
      'DELETE',
      `certification/seller/certificates/${certificate.certificateId}`,
      undefined,
      csrfToken,
    );
    busy.current = false;
    setDeleting(false);
    if (result.ok) {
      // Nothing is left to lose: the leave guard must not ask.
      setSaved(values);
      setConfirmDelete(false);
      toast.success(t('certification.draft.deleted'));
      router.push(CERTIFICATES_PATH);
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setConfirmDelete(false);
    fail(certificateProblemOf(result.failure));
  }

  const canDelete = canManage && certificate.deletable;
  const actions = canDelete ? (
    <>
      <span className="max-sm:hidden">
        <Button variant="destructive" onClick={() => setConfirmDelete(true)} disabled={saving}>
          {t('certification.draft.delete.action')}
        </Button>
      </span>
      <span className="sm:hidden">
        <Menu
          label={t('certification.form.more')}
          items={[
            {
              id: 'delete',
              label: t('certification.draft.delete.action'),
              tone: 'critical',
              disabled: saving,
              onSelect: () => setConfirmDelete(true),
            },
          ]}
        />
      </span>
    </>
  ) : undefined;

  const problemItems =
    problem === null
      ? []
      : Object.entries(problem.fields).map(([path, key]) => ({
          id: certificateFieldId(path),
          label: fieldLabel(t, path, items, locale),
          reason: errorText(path, key),
        }));

  const banners = [
    canManage ? null : (
      <div key="view-only" id={viewOnlyId}>
        <SettingsViewOnlyBanner title={t('settings.view-only.title')}>
          {t('certification.view-only.ask-owner')}
        </SettingsViewOnlyBanner>
      </div>
    ),
    canManage && type === undefined ? (
      <Banner key="type" tone="attention">
        {t('certification.error.type.inactive', { type: name })}
      </Banner>
    ) : null,
    canManage && type !== undefined && mode === null ? (
      <Banner key="locked" tone="info">
        {t('certification.form.locked')}
      </Banner>
    ) : null,
    pending ? (
      <Banner key="pending" tone="attention">
        {t('certification.edit-warning.banner')}
      </Banner>
    ) : null,
    editable && mode === 'correct' ? (
      <Banner key="correct" tone="attention" title={t('certification.changes.title')}>
        <p>{t('certification.form.correct.banner')}</p>
        {detail.decision == null ? null : <ReasonLines decision={detail.decision} />}
      </Banner>
    ) : null,
    editable && mode === 'renew' ? (
      <Banner key="renew" tone="info">
        {validUntil === null
          ? t('certification.form.renew.banner-plain')
          : t('certification.form.renew.banner', { date: validUntil })}
      </Banner>
    ) : null,
    outdated && detail.requirements !== undefined ? (
      <div
        key="requirements"
        ref={changedBanner}
        tabIndex={-1}
        className="scroll-mt-24 outline-none"
      >
        <RequirementsChangedBanner state={detail.requirements} typeCode={certificate.typeCode} />
      </div>
    ) : null,
    certificate.status === 'draft-issuer-not-listed' ? (
      <Banner key="issuer-request" tone="info">
        {t('certification.issuer-request.status.open')}{' '}
        {t('certification.issuer-request.status.open-help')}
      </Banner>
    ) : null,
    self && type !== undefined ? (
      <Banner key="claim" tone="info">
        {t('certification.form.claim.banner')}
      </Banner>
    ) : null,
    problem !== null && problemItems.length > 0 ? (
      <SettingsErrorSummary
        key="summary"
        title={t(
          onlyMissing ? 'certification.form.error.missing' : 'certification.form.error.summary',
          { count: problemItems.length },
        )}
        items={problemItems}
        focusSignal={summarySignal}
      />
    ) : null,
    problem !== null && problemItems.length === 0 ? (
      <div key="problem" aria-live="polite">
        <Banner tone={problem.then === 'reload' ? 'attention' : 'critical'}>
          {t(problem.key, { type: name })}
        </Banner>
      </div>
    ) : null,
  ].filter((node) => node !== null);

  const issuers = type?.issuers ?? [];
  // A draft opened again says when it was saved; one just started has not been saved yet.
  const showsSaved =
    savedOnce || (mode === 'draft' && certificate.lastChangedAt !== certificate.createdAt);
  const savedAt = formatInstantTime(
    (date, options) => format.dateTime(date, options),
    certificate.lastChangedAt,
    zone,
  );
  const status = dirty ? (
    t('certification.form.dirty')
  ) : showsSaved ? (
    <>
      <span>{t('certification.form.saved')}</span>
      {savedAt === null ? null : (
        <span> {t('certification.form.saved-at', { dateTime: savedAt })}</span>
      )}
    </>
  ) : null;
  const sharedFiles = {
    certificateId: certificate.certificateId,
    limits,
    editable,
    csrfToken,
    confirmWithdraw: pending ? confirmWithdraw : undefined,
    onWithdrawn: () => void onWithdrawn(),
    onStale: () => router.refresh(),
  };
  const handlers = { onBusyChange, onDocumentsChange };
  const certificateFiles = filesOf(documents, null);

  return (
    <SettingsPage
      title={title}
      statusBadge={<CertificateStatusBadge status={certificate.status} />}
      actions={actions}
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={() => void save()}
      dirty={dirty}
      dirtyCount={dirtyCount}
      leave={{
        title: t('settings.leave.title'),
        message: t('settings.leave.message', { count: dirtyCount, page: title }),
        stay: t('settings.leave.stay'),
        leave: t('settings.leave.leave'),
      }}
      overlay={
        <>
          {type !== undefined && editable ? (
            <IssuerRequestDialog
              open={requestOpen}
              typeCode={type.code}
              limits={limits}
              csrfToken={csrfToken}
              onClose={() => setRequestOpen(false)}
              onSent={() => {
                setRequestOpen(false);
                toast.success(t('certification.issuer-request.status.open'));
                router.refresh();
              }}
            />
          ) : null}
          <Dialog
            open={withdrawAsk !== null}
            title={t('certification.edit-warning.dialog.title')}
            onClose={() => answerWithdraw(false)}
            initialFocus={cancelWithdraw}
            actions={
              <>
                <Button
                  ref={cancelWithdraw}
                  variant="secondary"
                  onClick={() => answerWithdraw(false)}
                >
                  {t('certification.action.cancel')}
                </Button>
                <Button variant="primary" onClick={() => answerWithdraw(true)}>
                  {t('certification.edit-warning.dialog.action')}
                </Button>
              </>
            }
          >
            <p className="text-sm text-fg-secondary">
              {t('certification.edit-warning.dialog.body')}
            </p>
          </Dialog>
          <Dialog
            open={confirmDelete}
            title={t('certification.draft.delete.title')}
            onClose={() => (deleting ? undefined : setConfirmDelete(false))}
            initialFocus={cancelDelete}
            actions={
              <>
                <Button
                  ref={cancelDelete}
                  variant="secondary"
                  onClick={() => setConfirmDelete(false)}
                  disabled={deleting}
                >
                  {t('certification.action.cancel')}
                </Button>
                <Button
                  variant="destructive-solid"
                  onClick={() => void remove()}
                  loading={deleting}
                >
                  {t('certification.draft.delete.action')}
                </Button>
              </>
            }
          >
            <p className="text-sm text-fg-secondary">{t('certification.draft.delete.body')}</p>
          </Dialog>
        </>
      }
      saveBar={
        editable ? (
          <div className="max-md:sticky max-md:bottom-[calc(var(--mp-size-bottom-bar)+env(safe-area-inset-bottom))] max-md:z-10 max-md:-mx-4 max-md:bg-surface max-md:px-4 max-md:pb-3">
            <FormActionBar status={status === null ? null : <span role="status">{status}</span>}>
              <Button
                type="submit"
                variant="secondary"
                loading={saving && !reviewing}
                disabled={reviewing}
                loadingLabel={t('certification.form.saving')}
              >
                {t('certification.form.save-draft')}
              </Button>
              {pending ? null : (
                <Button
                  type="button"
                  onClick={() => void review()}
                  loading={reviewing}
                  softDisabled={uploading}
                  aria-describedby={uploading ? 'certificate-review-wait' : undefined}
                  loadingLabel={t('certification.form.saving')}
                >
                  {t('certification.form.review')}
                </Button>
              )}
              {uploading ? (
                <span id="certificate-review-wait" className="sr-only">
                  {t('certification.form.review-wait')}
                </span>
              ) : null}
            </FormActionBar>
          </div>
        ) : undefined
      }
    >
      <SettingsSection title={t('certification.form.title')}>
        {self ? (
          <>
            <SettingRow
              id="certificate-selfDeclared"
              label={t('certification.form.declaration.label')}
              error={fieldError('selfDeclared')}
              changed={changed('selfDeclared')}
              disabled={!editable}
            >
              <SettingCheckbox
                checked={values.selfDeclared}
                onChange={(event) => set('selfDeclared', event.target.checked)}
                text={t('certification.form.declaration.text', { type: name })}
              />
            </SettingRow>
            <SettingRow
              id="certificate-selfDeclarationNote"
              label={t('certification.form.declaration.note')}
              error={fieldError('selfDeclarationNote')}
              changed={changed('selfDeclarationNote')}
              disabled={!editable}
            >
              <SettingTextArea
                dir="auto"
                rows={4}
                maxLength={DECLARATION_NOTE_MAX}
                value={values.selfDeclarationNote}
                onChange={(event) => set('selfDeclarationNote', event.target.value)}
              />
            </SettingRow>
          </>
        ) : (
          <>
            {type === undefined || type.requiresIssuerRegistry ? (
              <SettingRow
                id="certificate-issuerId"
                label={t('certification.form.issuer.label')}
                help={
                  <>
                    {issuers.length === 0 && type !== undefined
                      ? t('certification.form.issuer.empty')
                      : t('certification.form.issuer.help')}
                    {editable && certificate.status !== 'draft-issuer-not-listed' ? (
                      <>
                        {' '}
                        <Button variant="link" type="button" onClick={() => setRequestOpen(true)}>
                          {t('certification.issuer-request.title')}
                        </Button>
                      </>
                    ) : null}
                  </>
                }
                error={fieldError('issuerId')}
                changed={changed('issuerId')}
                disabled={!editable || issuers.length === 0}
              >
                <SettingSelect
                  value={values.issuerId}
                  placeholder={t('certification.form.issuer.placeholder')}
                  options={issuers.map((issuer) => ({
                    value: issuer.issuerId,
                    label: issuer.displayName,
                  }))}
                  onChange={(event) => set('issuerId', event.target.value)}
                />
              </SettingRow>
            ) : null}
            <SettingRow
              id="certificate-certificateNumber"
              label={t('certification.form.number.label')}
              error={fieldError('certificateNumber')}
              changed={changed('certificateNumber')}
              disabled={!editable}
            >
              <SettingInput
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                maxLength={CERTIFICATE_NUMBER_MAX}
                value={values.certificateNumber}
                onChange={(event) => set('certificateNumber', event.target.value)}
              />
            </SettingRow>
            <SettingRow
              id="certificate-issueDate"
              label={t('certification.form.issue-date.label')}
              // The API needs it only to check the longest validity of the type.
              optionalLabel={
                type !== undefined && (type.maxValidityMonths ?? null) === null
                  ? t('certification.form.requirements.optional')
                  : undefined
              }
              error={fieldError('issueDate')}
              changed={changed('issueDate')}
              disabled={!editable}
            >
              <SettingInput
                type="date"
                value={values.issueDate}
                onChange={(event) => set('issueDate', event.target.value)}
              />
            </SettingRow>
          </>
        )}
        {type === undefined || type.requiresExpiry ? (
          <SettingRow
            id="certificate-expiryDate"
            label={t('certification.form.expiry-date.label')}
            help={
              <>
                {t('certification.form.expiry-date.help')}
                {zone === null ? null : (
                  <>
                    {' '}
                    {t('certification.form.zone-line', {
                      zoneName: t('certification.form.zone-time', { place: zonePlace(zone) }),
                    })}
                  </>
                )}
              </>
            }
            error={fieldError('expiryDate')}
            changed={changed('expiryDate')}
            disabled={!editable}
          >
            <SettingInput
              type="date"
              value={values.expiryDate}
              min={values.issueDate === '' ? undefined : values.issueDate}
              onChange={(event) => set('expiryDate', event.target.value)}
            />
          </SettingRow>
        ) : null}
      </SettingsSection>
      {items.length === 0 ? null : (
        <RequirementsSection
          items={items}
          changes={changes}
          values={answers}
          saved={savedAnswers}
          editable={editable}
          errorOf={fieldError}
          onAnswer={setAnswer}
          documents={documents}
          files={sharedFiles}
          handlers={handlers}
        />
      )}
      {showsDocuments(type, certificateFiles.length) ? (
        <DocumentsCard
          {...sharedFiles}
          documents={certificateFiles}
          otherFiles={documents.length - certificateFiles.length}
          required={type?.requiresDocument === true}
          error={fieldError('documents')}
          onBusyChange={(value) => onBusyChange('documents', value)}
          onDocumentsChange={(next) => onDocumentsChange('documents', next)}
        />
      ) : null}
      {editable && !pending && hadOldFiles ? (
        <OldFilesSection
          own={oldFiles}
          error={fieldError(OLD_FILES_FIELD)}
          files={sharedFiles}
          handlers={handlers}
        />
      ) : null}
    </SettingsPage>
  );
}

/** The reason of the decision on a correction: the Market's words and the panel's next step. */
function ReasonLines({ decision }: { readonly decision: CertificateDecision }) {
  const t = useTranslations();
  const next = decision.nextStep === null ? null : nextStepKey(decision.nextStep);
  return (
    <div className="mt-2 flex flex-col gap-1" data-testid="form-reason">
      {decision.reasonLabel === null ? null : (
        <p dir="auto" className="font-medium">
          {decision.reasonLabel}
        </p>
      )}
      {next === null ? null : <p>{t(next)}</p>}
      {decision.reasonText === null || decision.reasonText.trim() === '' ? null : (
        <blockquote dir="auto" className="whitespace-pre-line border-s-2 border-current ps-3">
          {t('certification.status.quote', { text: decision.reasonText })}
        </blockquote>
      )}
    </div>
  );
}

/** The Documents card shows for a type that takes files, and whenever files are already there. */
function showsDocuments(type: CertificateTypeOption | undefined, count: number): boolean {
  if (count > 0) return true;
  if (type === undefined) return false;
  return type.requiresDocument || type.verificationMode !== 'SELF_DECLARATION';
}

/** The files of one place on the form, by its field. */
function placeFiles(
  documents: readonly CertificateDocument[],
  place: string,
  items: readonly CertificateRequirement[],
): readonly CertificateDocument[] {
  if (place === 'documents') return filesOf(documents, null);
  if (place === OLD_FILES_FIELD) return filesNotAsked(documents, items);
  return documents.filter((file) => answerPath(file.requirementKey ?? '') === place);
}

function fieldLabel(
  t: (key: string) => string,
  path: string,
  items: readonly CertificateRequirement[],
  locale: string,
): string {
  const asked = items.find((item) => answerPath(item.key) === path);
  if (asked !== undefined) return requirementTitle(asked, locale).text;
  switch (path) {
    case 'issuerId':
      return t('certification.form.issuer.label');
    case 'certificateNumber':
      return t('certification.form.number.label');
    case 'issueDate':
      return t('certification.form.issue-date.label');
    case 'expiryDate':
      return t('certification.form.expiry-date.label');
    case 'selfDeclared':
      return t('certification.form.declaration.label');
    case 'selfDeclarationNote':
      return t('certification.form.declaration.note');
    case 'documents':
      return t('certification.upload.title');
    case OLD_FILES_FIELD:
      return t('certification.form.old-files.title');
    default:
      return t('certification.form.title');
  }
}
