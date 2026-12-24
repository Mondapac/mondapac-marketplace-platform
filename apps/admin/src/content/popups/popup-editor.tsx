'use client';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  PageHeader,
  Select,
  SwitchRow,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../../api/client.ts';
import { BlockedWordsWarning, fieldKeyOf } from '../blocked-words-warning.tsx';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { shortInstantInZone } from '../../shared/format.ts';
import { localToInstant } from '../slides/zone-time.ts';
import { PopupHeaderActions } from './popup-header-actions.tsx';
import {
  countOf,
  emptyForm,
  formOf,
  hasErrors,
  mapProblems,
  newRow,
  requestOf,
  sameForm,
  validate,
  type FieldCode,
  type FieldErrors,
  type FormField,
  type PageRow,
  type PopupFormState,
  type RowErrors,
} from './popup-form.ts';
import { STATUS_TONE } from './popup-labels.tsx';
import { PopupOfferFields } from './popup-offer.tsx';
import { PopupPerformance } from './popup-performance.tsx';
import { formSubject, savedSubject, type PreviewSubject } from './popup-preview-subject.ts';
import { PopupPreviewWindow } from './popup-preview-window.tsx';
import {
  ALT_MAX,
  BODY_MAX,
  CTA_MAX,
  DEVICES,
  EYEBROW_MAX,
  HEADLINE_MAX,
  IMAGE_KEYS,
  MAX_PAGES,
  MAX_WINDOW_DAYS,
  NAME_MAX,
  PAGE_SCOPES,
  POPUPS_API_PATH,
  POPUPS_PATH,
  POPUP_FORMATS,
  PRIORITY_MAX,
  PRIORITY_MIN,
  AREAS_SERVED,
  SCOPES_WITH_ID,
  TRIGGERS,
  UNSERVED_PAGE_SCOPES,
  isKnownStatus,
  popupPath,
  type PopupDetail,
  type PopupGates,
} from './popup-types.ts';
import { usePopupOffers } from './use-popup-offers.ts';

const MAX: Partial<Record<FormField, number>> = {
  internalName: NAME_MAX,
  eyebrow: EYEBROW_MAX,
  headline: HEADLINE_MAX,
  body: BODY_MAX,
  ctaLabel: CTA_MAX,
  dismissLabel: CTA_MAX,
  alt: ALT_MAX,
};

type Problem = { readonly text: string } | null;

/** "24 / 60" under a field, in the critical colour once the text is too long. */
function Hint({
  text,
  value,
  max,
  counter,
}: {
  readonly text: string;
  readonly value: string;
  readonly max: number;
  readonly counter: (count: number) => string;
}) {
  const count = countOf(value);
  return (
    <span className="flex items-start justify-between gap-x-3">
      <span className="min-w-0">{text}</span>
      <span className={`shrink-0 ${count > max ? 'text-critical-fg' : ''}`}>{counter(count)}</span>
    </span>
  );
}

function Section({
  id,
  title,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-5 rounded-lg border border-line bg-surface p-4 sm:p-6"
    >
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * One popup's page: the status and its commands, the form (what buyers read, where and to whom it
 * shows, when and how often, the window and priority), and the saved versions. Preview opens the
 * buyer site in a window, with the form as it stands (PR 2.3).
 * `popup` is absent on /new. Without the edit permission (or on an archived popup) the form is
 * read-only and has no Save bar. Every save is a new draft version; buyers see a draft only after
 * a second platform admin approves it.
 */
export function PopupEditor({
  popup,
  gates,
  csrfToken,
  zone,
  startReview = false,
}: {
  readonly popup: PopupDetail | null;
  readonly gates: PopupGates;
  readonly csrfToken: string;
  /** The IANA zone dates are shown and typed in. */
  readonly zone: string;
  /** The list's Review link: the approval dialog opens at once. */
  readonly startReview?: boolean;
}) {
  const t = useTranslations('content.popups.editor');
  const tstatus = useTranslations('content.popups.status');
  const tblocked = useTranslations('content.blocked-words-warning.field');
  const tformat = useTranslations('content.popups.format');
  const locale = useLocale();
  const router = useRouter();
  const written = (local: string): string | null => {
    const instant = localToInstant(local, zone);
    return instant === null
      ? null
      : new Intl.DateTimeFormat(locale, {
          dateStyle: 'long',
          timeStyle: 'short',
          timeZone: zone,
        }).format(new Date(instant));
  };
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [detail, setDetail] = useState<PopupDetail | null>(popup);
  const [baseline, setBaseline] = useState<PopupFormState>(() =>
    popup === null ? emptyForm(new Date(), zone) : formOf(popup, zone),
  );
  const [form, setForm] = useState<PopupFormState>(baseline);
  const startsWritten = written(form.startsAt);
  const endsWritten = written(form.endsAt);
  const windowText =
    startsWritten === null || endsWritten === null
      ? null
      : { starts: startsWritten, ends: endsWritten };
  const [errors, setErrors] = useState<FieldErrors>({});
  const [rowErrors, setRowErrors] = useState<RowErrors>({});
  const [problem, setProblem] = useState<Problem>(null);
  const [pending, setPending] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const [previewing, setPreviewing] = useState<PreviewSubject | null>(null);

  const archived = detail?.status === 'archived';
  const editable = gates.edit && !archived;
  const creating = detail === null;
  const dirty = !sameForm(form, baseline);
  const offers = usePopupOffers(editable, form.offer, detail?.offers ?? {});
  const leaveGuard = useEditorLeaveGuard(dirty && gates.edit, t('form'));

  // After a refused save the first marked field takes focus, so the reason is read at once.
  useEffect(() => {
    if (focusRequest === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusRequest]);

  function change(patch: Partial<PopupFormState>, ...fields: FormField[]) {
    setForm((previous) => ({ ...previous, ...patch }));
    if (fields.length > 0) {
      setErrors((previous) => {
        const next = { ...previous };
        for (const field of fields) delete next[field];
        return next;
      });
    }
  }
  function changeRow(key: string, patch: Partial<PageRow>) {
    setForm((previous) => ({
      ...previous,
      pages: previous.pages.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    }));
    setRowErrors((previous) => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }

  function messageFor(field: FormField, code: FieldCode): string {
    if (field === 'alt' && code === 'required') return t('error.alt-required');
    if (field === 'ctaPath' && code === 'path') return t('error.cta-path');
    if (field === 'offer') {
      return t(form.offer?.kind === 'product-special' ? 'error.offer-product' : 'error.offer');
    }
    if (field === 'areas' && code === 'format') return t('error.areas-format');
    return t(`error.${code}`, { max: MAX[field] ?? 0 });
  }
  const errorOf = (field: FormField): string | undefined => {
    const code = errors[field];
    return code === undefined ? undefined : messageFor(field, code);
  };

  function failWith(found: FieldErrors, rows: RowErrors, summary = t('error.summary')) {
    setErrors(found);
    setRowErrors(rows);
    setProblem({ text: summary });
    setFocusRequest((n) => n + 1);
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!editable || inFlight.current) return;
    setProblem(null);
    const checked = validate(form, zone);
    if (hasErrors(checked)) {
      failWith(checked.fields, checked.rows);
      return;
    }
    setErrors({});
    setRowErrors({});
    const body = requestOf(form, zone, creating);
    if (body === null) {
      setProblem({ text: t('error.generic') });
      return;
    }
    inFlight.current = true;
    setPending(true);
    try {
      const result = creating
        ? await callApi<PopupDetail>('POST', POPUPS_API_PATH, body, csrfToken)
        : await callApi<PopupDetail>('PUT', `${POPUPS_API_PATH}/${detail.id}`, body, csrfToken);
      if (result.ok) {
        if (creating) {
          toast.flash('success', t('saved', { version: result.body.draft?.versionNo ?? 0 }));
          router.push(popupPath(result.body.id));
          return;
        }
        const next = formOf(result.body, zone);
        setDetail(result.body);
        setBaseline(next);
        setForm(next);
        toast.success(t('saved', { version: result.body.draft?.versionNo ?? 0 }));
        return;
      }
      const failure = result.failure;
      if (failure.status === 401) {
        router.replace('/session-ended');
        return;
      }
      if (failure.code === 'validation.failed') {
        const mapped = mapProblems(form, failure.details?.fields ?? []);
        if (Object.keys(mapped.fields).length > 0 || Object.keys(mapped.rows).length > 0) {
          failWith(mapped.fields, mapped.rows);
        } else {
          setProblem({ text: t('error.generic') });
        }
        return;
      }
      const text =
        failure.code === 'network'
          ? t('error.network')
          : failure.code === 'storefront.popup-archived'
            ? t('error.archived')
            : failure.code === 'storefront.popup-version-limit'
              ? t('error.version-limit')
              : failure.code === 'storefront.popup-not-found'
                ? t('error.not-found')
                : failure.status === 403
                  ? t('error.denied')
                  : t('error.generic');
      setProblem({ text });
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  /** The saved version when nothing changed, else the form as it stands, checked as a save is. */
  function preview() {
    setProblem(null);
    if (!creating && !dirty) {
      setPreviewing(savedSubject(detail));
      return;
    }
    const checked = validate(form, zone);
    if (hasErrors(checked)) {
      failWith(checked.fields, checked.rows, t('error.preview'));
      return;
    }
    setErrors({});
    setRowErrors({});
    setPreviewing(formSubject(form, zone, detail));
  }
  function previewRefused(problems: readonly { readonly path: string; readonly code: string }[]) {
    setPreviewing(null);
    const mapped = mapProblems(form, problems);
    failWith(mapped.fields, mapped.rows, t('error.preview'));
  }

  function discard() {
    setForm(baseline);
    setErrors({});
    setRowErrors({});
    setProblem(null);
  }

  const status = detail?.status ?? null;
  const previewButton = (
    <Button variant="secondary" onClick={preview}>
      {t('preview')}
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-col items-start gap-1">
          <BackLink href={POPUPS_PATH} label={t('back')} />
          <PageHeader title={detail === null ? t('title-new') : detail.internalName} />
          {detail === null ? null : (
            <div
              className="flex flex-wrap items-center gap-2"
              aria-label={t('versions')}
              role="group"
            >
              {detail.live !== null || status === 'archived' ? (
                <Badge
                  tone={status !== null && isKnownStatus(status) ? STATUS_TONE[status] : 'neutral'}
                >
                  {detail.live === null
                    ? tstatus('archived')
                    : t('version', {
                        status:
                          status !== null && isKnownStatus(status)
                            ? tstatus(status)
                            : tstatus('unknown'),
                        version: detail.live.versionNo,
                      })}
                </Badge>
              ) : (
                <Badge tone="neutral">{t('not-live')}</Badge>
              )}
              {detail.draft === null ? null : (
                <Badge tone={detail.pending ? 'attention' : 'neutral'}>
                  {t(detail.pending ? 'draft-pending' : 'draft-open', {
                    version: detail.draft.versionNo,
                  })}
                </Badge>
              )}
            </div>
          )}
        </div>
        {detail === null ? (
          previewButton
        ) : (
          <PopupHeaderActions
            popup={detail}
            gates={gates}
            csrfToken={csrfToken}
            zone={zone}
            unsaved={dirty}
            startReview={startReview}
            preview={previewButton}
            onChange={(next) => {
              const same = formOf(next, zone);
              setDetail(next);
              if (!dirty) {
                setBaseline(same);
                setForm(same);
              }
            }}
            onDone={(message) => toast.success(message)}
          />
        )}
      </div>
      {detail !== null && detail.pending && !archived ? (
        <Banner tone="info" title={t('pending-title')}>
          {t('pending-body')}
        </Banner>
      ) : null}
      {detail !== null && detail.attention.includes('target-not-served') ? (
        <Banner tone="attention" title={t('not-served-title')}>
          {t('not-served-body')}
        </Banner>
      ) : null}
      {detail !== null && detail.attention.includes('offer-missing') ? (
        <Banner tone="attention" title={t('offer-missing-title')}>
          {t('offer-missing-body')}
        </Banner>
      ) : null}
      <BlockedWordsWarning
        places={(detail?.blockedFields ?? []).map((path) => tblocked(fieldKeyOf(path)))}
      />
      {!gates.edit ? <Banner tone="info">{t('read-only')}</Banner> : null}
      {gates.edit && archived ? <Banner tone="info">{t('archived')}</Banner> : null}
      {creating && gates.edit ? <Banner tone="info">{t('new-note')}</Banner> : null}
      <form
        ref={formRef}
        aria-label={t('form')}
        noValidate
        onSubmit={(event) => void save(event)}
        className="flex min-w-0 flex-col gap-4"
      >
        {problem === null ? null : <Banner tone="critical">{problem.text}</Banner>}
        <fieldset disabled={!editable} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          <Section id="popup-content" title={t('section.content')}>
            {creating ? (
              <fieldset className="m-0 min-w-0 border-0 p-0 @container">
                <legend className="mb-1.5 p-0 text-sm font-medium text-fg">{t('format')}</legend>
                <div className="grid gap-3 @lg:grid-cols-2">
                  {POPUP_FORMATS.map((format) => (
                    <label
                      key={format}
                      className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md border border-line-input bg-surface p-3 has-checked:border-accent has-checked:bg-selected has-focus-visible:outline-2 has-focus-visible:outline-focus"
                    >
                      <input
                        type="radio"
                        name="popup-format"
                        value={format}
                        checked={form.format === format}
                        onChange={() => change({ format })}
                        className="mt-1 size-4 shrink-0 accent-accent"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-fg">{tformat(format)}</span>
                        <span className="block text-sm text-fg-muted">
                          {t(`format-help.${format}`)}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <p className="text-sm text-fg">
                {t('format-fixed', { format: tformat(form.format) })}
              </p>
            )}
            <TextField
              label={t('name')}
              value={form.internalName}
              autoComplete="off"
              error={errorOf('internalName')}
              help={
                <Hint
                  text={t('name-help')}
                  value={form.internalName}
                  max={NAME_MAX}
                  counter={(count) => t('counter', { count, max: NAME_MAX })}
                />
              }
              onChange={(event) => change({ internalName: event.target.value }, 'internalName')}
            />
            {form.format === 'top-bar' ? null : (
              <TextField
                label={t('eyebrow')}
                optionalLabel={t('optional')}
                value={form.eyebrow}
                autoComplete="off"
                error={errorOf('eyebrow')}
                help={
                  <Hint
                    text={t('eyebrow-help')}
                    value={form.eyebrow}
                    max={EYEBROW_MAX}
                    counter={(count) => t('counter', { count, max: EYEBROW_MAX })}
                  />
                }
                onChange={(event) => change({ eyebrow: event.target.value }, 'eyebrow')}
              />
            )}
            <TextField
              label={t('headline')}
              value={form.headline}
              autoComplete="off"
              error={errorOf('headline')}
              help={
                <Hint
                  text={t('headline-help')}
                  value={form.headline}
                  max={HEADLINE_MAX}
                  counter={(count) => t('counter', { count, max: HEADLINE_MAX })}
                />
              }
              onChange={(event) => change({ headline: event.target.value }, 'headline')}
            />
            {form.format === 'top-bar' ? null : (
              <TextAreaField
                label={t('body')}
                optionalLabel={t('optional')}
                rows={3}
                value={form.body}
                error={errorOf('body')}
                help={
                  <Hint
                    text={t('body-help')}
                    value={form.body}
                    max={BODY_MAX}
                    counter={(count) => t('counter', { count, max: BODY_MAX })}
                  />
                }
                onChange={(event) => change({ body: event.target.value }, 'body')}
              />
            )}
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField
                label={t('cta')}
                value={form.ctaLabel}
                autoComplete="off"
                error={errorOf('ctaLabel')}
                help={
                  <Hint
                    text={t('cta-help')}
                    value={form.ctaLabel}
                    max={CTA_MAX}
                    counter={(count) => t('counter', { count, max: CTA_MAX })}
                  />
                }
                onChange={(event) => change({ ctaLabel: event.target.value }, 'ctaLabel')}
              />
              <TextField
                label={t('cta-path')}
                value={form.ctaPath}
                autoComplete="off"
                spellCheck={false}
                error={errorOf('ctaPath')}
                help={t('cta-path-help')}
                onChange={(event) => change({ ctaPath: event.target.value }, 'ctaPath')}
              />
            </div>
            <TextField
              label={t('dismiss')}
              optionalLabel={t('optional')}
              value={form.dismissLabel}
              autoComplete="off"
              error={errorOf('dismissLabel')}
              help={
                <Hint
                  text={t('dismiss-help')}
                  value={form.dismissLabel}
                  max={CTA_MAX}
                  counter={(count) => t('counter', { count, max: CTA_MAX })}
                />
              }
              onChange={(event) => change({ dismissLabel: event.target.value }, 'dismissLabel')}
            />
            {form.format === 'top-bar' ? null : (
              <>
                <Select
                  label={t('image')}
                  placeholder={t('image-none')}
                  value={form.imageRef}
                  error={errorOf('imageRef')}
                  help={t('image-help')}
                  options={IMAGE_KEYS.map((key) => ({
                    value: key,
                    label: t(`image-key.${key}`),
                  }))}
                  onChange={(event) => change({ imageRef: event.target.value }, 'imageRef', 'alt')}
                />
                {form.imageRef === '' ? null : (
                  <>
                    <SwitchRow
                      label={t('decorative')}
                      help={t('decorative-help')}
                      checked={form.decorative}
                      changed={form.decorative !== baseline.decorative}
                      onCheckedChange={(checked) => change({ decorative: checked }, 'alt')}
                    />
                    {form.decorative ? null : (
                      <TextField
                        label={t('alt')}
                        value={form.alt}
                        autoComplete="off"
                        error={errorOf('alt')}
                        help={
                          <Hint
                            text={t('alt-help')}
                            value={form.alt}
                            max={ALT_MAX}
                            counter={(count) => t('counter', { count, max: ALT_MAX })}
                          />
                        }
                        onChange={(event) => change({ alt: event.target.value }, 'alt')}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </Section>

          <Section id="popup-offer" title={t('section.offer')}>
            <PopupOfferFields
              offer={form.offer}
              offers={offers}
              zone={zone}
              disabled={!editable}
              error={errorOf('offer')}
              onChange={(offer) => change({ offer }, 'offer')}
            />
          </Section>

          <Section id="popup-where" title={t('section.where')}>
            <Select
              label={t('devices')}
              value={form.devices}
              help={t('devices-help')}
              options={DEVICES.map((device) => ({ value: device, label: t(`device.${device}`) }))}
              onChange={(event) =>
                change({
                  devices:
                    event.target.value === 'desktop' || event.target.value === 'mobile'
                      ? event.target.value
                      : 'all',
                })
              }
            />
            <p className="text-sm text-fg-muted">{t('audience-note')}</p>
            <TextAreaField
              label={t('areas')}
              optionalLabel={t('optional')}
              rows={2}
              value={form.areas}
              spellCheck={false}
              // The buyer site does not use areas yet (Y5): off with the reason; an old draft
              // that names areas keeps the field open so they can be cleared.
              disabled={!AREAS_SERVED && form.areas.trim() === ''}
              error={errorOf('areas')}
              help={
                AREAS_SERVED
                  ? t('areas-help')
                  : t(form.areas.trim() === '' ? 'areas-not-served' : 'areas-not-served-clear')
              }
              onChange={(event) => change({ areas: event.target.value }, 'areas')}
            />
            <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
              <legend className="mb-1 p-0 text-sm font-medium text-fg">{t('pages')}</legend>
              <p className="text-sm text-fg-muted">{t('pages-help')}</p>
              {errorOf('pages') === undefined ? null : (
                <p role="alert" className="text-sm text-critical-fg">
                  {errorOf('pages')}
                </p>
              )}
              {form.pages.map((row, index) => (
                <PageRowEditor
                  key={row.key}
                  row={row}
                  index={index}
                  count={form.pages.length}
                  error={rowErrors[row.key]}
                  disabled={!editable}
                  onChange={(patch) => changeRow(row.key, patch)}
                  onRemove={() =>
                    change({ pages: form.pages.filter((each) => each.key !== row.key) }, 'pages')
                  }
                />
              ))}
              {editable && form.pages.length < MAX_PAGES ? (
                <button
                  type="button"
                  onClick={() => change({ pages: [...form.pages, newRow('all')] }, 'pages')}
                  className="self-start rounded-md border border-line-control bg-surface px-3 py-1.5 text-sm font-medium text-link hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {t('add-page')}
                </button>
              ) : null}
            </fieldset>
          </Section>

          <Section id="popup-timing" title={t('section.timing')}>
            <Select
              label={t('trigger')}
              value={form.trigger}
              help={t(`trigger-help.${form.trigger}`)}
              options={TRIGGERS.map((trigger) => ({
                value: trigger,
                label: t(`trigger-option.${trigger}`),
              }))}
              onChange={(event) => {
                const next = TRIGGERS.find((candidate) => candidate === event.target.value);
                change({ trigger: next ?? 'delay' }, 'delaySeconds');
              }}
            />
            {form.trigger === 'delay' ? (
              <TextField
                label={t('delay')}
                inputMode="numeric"
                value={form.delaySeconds}
                error={errorOf('delaySeconds')}
                help={t('delay-help')}
                onChange={(event) => change({ delaySeconds: event.target.value }, 'delaySeconds')}
              />
            ) : null}
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-2">
                <TextField
                  label={t('rest')}
                  inputMode="numeric"
                  value={form.restDays}
                  disabled={form.neverAgain}
                  error={errorOf('restDays')}
                  help={t('rest-help')}
                  onChange={(event) => change({ restDays: event.target.value }, 'restDays')}
                />
              </div>
              <TextField
                label={t('max-views')}
                inputMode="numeric"
                value={form.maxViews}
                error={errorOf('maxViews')}
                help={t('max-views-help')}
                onChange={(event) => change({ maxViews: event.target.value }, 'maxViews')}
              />
            </div>
            <SwitchRow
              label={t('never-again')}
              checked={form.neverAgain}
              changed={form.neverAgain !== baseline.neverAgain}
              onCheckedChange={(checked) => change({ neverAgain: checked }, 'restDays')}
            />
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField
                label={t('starts')}
                type="datetime-local"
                value={form.startsAt}
                error={errorOf('startsAt')}
                onChange={(event) => change({ startsAt: event.target.value }, 'startsAt')}
              />
              <TextField
                label={t('ends')}
                type="datetime-local"
                value={form.endsAt}
                error={errorOf('endsAt')}
                help={t('ends-help', { days: MAX_WINDOW_DAYS })}
                onChange={(event) => change({ endsAt: event.target.value }, 'endsAt')}
              />
            </div>
            <p className="text-sm text-fg-muted">
              {t('zone', { zone })}
              {windowText === null ? null : ` ${t('window-written', windowText)}`}
            </p>
            <TextField
              label={t('priority')}
              inputMode="numeric"
              value={form.priority}
              error={errorOf('priority')}
              help={t('priority-help', { min: PRIORITY_MIN, max: PRIORITY_MAX })}
              onChange={(event) => change({ priority: event.target.value }, 'priority')}
            />
          </Section>
        </fieldset>
        {editable ? (
          <FormSaveBar
            dirty={dirty}
            saving={pending}
            saveLabel={t('save')}
            note={t('approval-note')}
            {...(creating ? { emptySummary: t('bar-new') } : {})}
            onDiscard={discard}
          />
        ) : null}
        {leaveGuard}
        {detail === null ? null : (
          <PopupPerformance
            popupId={detail.id}
            everLive={
              detail.live !== null || detail.versions.some((version) => version.approvedAt !== null)
            }
          />
        )}
        {detail === null || detail.versions.length === 0 ? null : (
          <section
            aria-labelledby="popup-versions"
            className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4 sm:p-6"
          >
            <h2 id="popup-versions" className="text-base font-semibold">
              {t('versions-title')}
            </h2>
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
              {detail.versions.map((version) => (
                <li key={version.id} className="flex flex-wrap gap-x-3 gap-y-1">
                  <span className="font-medium">
                    {t('version-no', { version: version.versionNo })}
                  </span>
                  <span className="text-fg-muted">
                    {t('version-saved', {
                      when: shortInstantInZone(version.createdAt, locale, zone),
                    })}
                  </span>
                  <span className="text-fg-muted">
                    {version.approvedAt === null
                      ? t('version-not-approved')
                      : t('version-approved', {
                          when: shortInstantInZone(version.approvedAt, locale, zone),
                        })}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </form>
      {previewing === null ? null : (
        <PopupPreviewWindow
          name={form.internalName.trim() || t('title-new')}
          subject={previewing}
          csrfToken={csrfToken}
          onClose={() => setPreviewing(null)}
          onRefused={previewRefused}
        />
      )}
    </div>
  );
}

function PageRowEditor({
  row,
  index,
  count,
  error,
  disabled,
  onChange,
  onRemove,
}: {
  readonly row: PageRow;
  readonly index: number;
  readonly count: number;
  readonly error: FieldCode | undefined;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<PageRow>) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations('content.popups.editor');
  const needsId = SCOPES_WITH_ID.includes(row.scope);
  const errorText =
    error === undefined
      ? undefined
      : error === 'required'
        ? t('error.scope-id-required')
        : error === 'duplicate'
          ? t('error.page-duplicate')
          : t('error.scope-id-format');
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-md border border-line p-3">
      <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <Select
          label={t('page-scope', { n: index + 1 })}
          value={row.scope}
          options={PAGE_SCOPES.map((scope) =>
            UNSERVED_PAGE_SCOPES.includes(scope)
              ? {
                  value: scope,
                  label: t('scope-not-served', { scope: t(`scope.${scope}`) }),
                  disabled: true,
                }
              : { value: scope, label: t(`scope.${scope}`) },
          )}
          onChange={(event) => {
            const next = PAGE_SCOPES.find((candidate) => candidate === event.target.value);
            onChange({ scope: next ?? 'home', scopeId: '', includeSubcategories: false });
          }}
        />
        {needsId ? (
          <TextField
            label={t(`scope-id.${row.scope}`)}
            optionalLabel={
              row.scope === 'category' || row.scope === 'product' ? t('optional') : undefined
            }
            value={row.scopeId}
            autoComplete="off"
            spellCheck={false}
            error={errorText}
            help={t('scope-id-help')}
            onChange={(event) => onChange({ scopeId: event.target.value })}
          />
        ) : null}
      </div>
      {row.scope === 'category' && row.scopeId.trim() !== '' ? (
        <SwitchRow
          label={t('subcategories')}
          checked={row.includeSubcategories}
          onCheckedChange={(checked) => onChange({ includeSubcategories: checked })}
        />
      ) : null}
      {UNSERVED_PAGE_SCOPES.includes(row.scope) ? (
        <p className="text-sm text-attention-fg">{t('scope-not-served-note')}</p>
      ) : null}
      {!needsId && errorText !== undefined ? (
        <p role="alert" className="text-sm text-critical-fg">
          {errorText}
        </p>
      ) : null}
      {!disabled && count > 1 ? (
        <button
          type="button"
          onClick={onRemove}
          className="self-start text-sm font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
        >
          {t('remove-page', { n: index + 1 })}
        </button>
      ) : null}
    </div>
  );
}
