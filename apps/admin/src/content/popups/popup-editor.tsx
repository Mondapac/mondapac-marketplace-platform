'use client';

import { BackLink, Badge, Banner, Button, PageHeader, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../api/client.ts';
import { BlockedWordsWarning, fieldKeyOf } from '../blocked-words-warning.tsx';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { useSiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import {
  CampaignDatesNote,
  HiddenByCampaignBadge,
  useCampaignsOf,
  useContentCampaigns,
} from '../campaign-dates/campaign-notes.tsx';
import { EditorCard, type PopupSectionProps } from './popup-fields.tsx';
import {
  emptyForm,
  formOf,
  hasErrors,
  mapProblems,
  requestOf,
  sameForm,
  validate,
  withOfferEnd,
  type FieldCode,
  type FieldErrors,
  type FormField,
  type PageRow,
  type PopupFormState,
  type RowErrors,
} from './popup-form.ts';
import { PopupHeaderActions } from './popup-header-actions.tsx';
import { STATUS_TONE } from './popup-labels.tsx';
import { PopupOfferFields } from './popup-offer.tsx';
import { PopupPerformance } from './popup-performance.tsx';
import {
  formSubject,
  savedSubject,
  versionSubject,
  type PreviewSubject,
} from './popup-preview-subject.ts';
import { PopupPreviewWindow } from './popup-preview-window.tsx';
import { PopupContentSection } from './popup-section-content.tsx';
import { PopupSectionNav } from './popup-section-nav.tsx';
import { PopupOrderSection } from './popup-section-order.tsx';
import { PopupTimingSection } from './popup-section-timing.tsx';
import { PopupWhereSection } from './popup-section-where.tsx';
import { FORM_SECTIONS, sectionStates, type EditorSection } from './popup-sections.ts';
import {
  ALT_MAX,
  BENEFIT_MAX,
  BODY_MAX,
  CTA_MAX,
  DESCRIPTION_MAX,
  EYEBROW_MAX,
  HEADLINE_MAX,
  MAX_PAGES,
  NAME_MAX,
  POPUPS_API_PATH,
  POPUPS_PATH,
  currentVersion,
  isKnownStatus,
  namesOffer,
  popupPath,
  type PopupDetail,
  type PopupGates,
  type PopupPictureAccess,
} from './popup-types.ts';
import { PopupTranslationsLine } from './popup-translations.tsx';
import { PopupVersions } from './popup-versions.tsx';
import { usePopupOffers } from './use-popup-offers.ts';

const MAX: Partial<Record<FormField, number>> = {
  internalName: NAME_MAX,
  eyebrow: EYEBROW_MAX,
  headline: HEADLINE_MAX,
  body: BODY_MAX,
  benefit1: BENEFIT_MAX,
  benefit2: BENEFIT_MAX,
  benefit3: BENEFIT_MAX,
  ctaLabel: CTA_MAX,
  dismissLabel: CTA_MAX,
  alt: ALT_MAX,
  description: DESCRIPTION_MAX,
};

const NO_PICTURE_ACCESS: PopupPictureAccess = { marketId: '', browse: false, upload: false };

type Problem = { readonly text: string } | null;

/**
 * One popup's page: the status and its commands, a list of the parts, and the form in a fixed order
 * (content, offer, where, when and how often, order) with the numbers and the saved versions under
 * it. Preview opens the buyer site in a window, with the form as it stands (PR 2.3).
 * `popup` is absent on /new (popup-new.tsx asks for the format and a template first). Without the
 * edit permission (or on an archived popup) the form is read-only and has no Save bar. Every save is
 * a new draft version; buyers see a draft only after a second platform admin approves it.
 */
export function PopupEditor({
  popup,
  start,
  gates,
  csrfToken,
  zone,
  canTranslate = false,
  canOpenCampaigns = false,
  startReview = false,
  pictures = NO_PICTURE_ACCESS,
}: {
  readonly popup: PopupDetail | null;
  /** What a new popup starts with (the start window's choice); an empty form without it. */
  readonly start?: PopupFormState;
  readonly gates: PopupGates;
  readonly csrfToken: string;
  /** The IANA zone dates are shown and typed in. */
  readonly zone: string;
  /** The signed-in admin may write translations (Content › Translations). */
  readonly canTranslate?: boolean;
  /** The signed-in admin may open the page of a marketing campaign. */
  readonly canOpenCampaigns?: boolean;
  /** The list's Review link: the approval dialog opens at once. */
  readonly startReview?: boolean;
  /** What the admin may do in the slide library; without it only the ready-made pictures. */
  readonly pictures?: PopupPictureAccess;
}) {
  const t = useTranslations('content.popups.editor');
  const tstatus = useTranslations('content.popups.status');
  const tblocked = useTranslations('content.blocked-words-warning.field');
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [detail, setDetail] = useState<PopupDetail | null>(popup);
  const [baseline, setBaseline] = useState<PopupFormState>(() =>
    popup === null ? (start ?? emptyForm(new Date(), zone)) : formOf(popup, zone),
  );
  const [form, setForm] = useState<PopupFormState>(baseline);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [rowErrors, setRowErrors] = useState<RowErrors>({});
  const [problem, setProblem] = useState<Problem>(null);
  const [pending, setPending] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  // Counts discards and restores: the ready choices of the timing section are read from the form again.
  const [resets, setResets] = useState(0);
  // Pictures on their way to the library: nothing is saved or discarded meanwhile.
  const [uploads, setUploads] = useState(0);
  const [previewing, setPreviewing] = useState<PreviewSubject | null>(null);

  const campaigns = useCampaignsOf(useContentCampaigns('POPUP'), detail?.id ?? null);

  const archived = detail?.status === 'archived';
  const editable = gates.edit && !archived;
  const creating = detail === null;
  const dirty = uploads > 0 || !sameForm(form, baseline);
  const offers = usePopupOffers(editable, form.offer, detail?.offers ?? {});
  const offer =
    form.offer !== null && namesOffer(form.offer) ? offers.viewOf(form.offer) : undefined;
  const offerChanged = detail?.signUpOfferChanged === true;
  // What a save sends: a popup that ends with its offer has the end the offer gives it now.
  const sent = withOfferEnd(form, offer, zone);
  // One read of the category tree for the button's page and the pages the popup shows on.
  const categories = useSiteCategories();
  const leaveGuard = useEditorLeaveGuard(dirty && gates.edit, t('form'));

  // After a refused save the first marked field takes focus, so the reason is read at once.
  useEffect(() => {
    if (focusRequest === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusRequest]);

  const change: PopupSectionProps['change'] = (patch, ...fields) => {
    setForm((previous) => ({
      ...previous,
      ...(typeof patch === 'function' ? patch(previous) : patch),
    }));
    if (fields.length > 0) {
      setErrors((previous) => {
        const next = { ...previous };
        for (const field of fields) delete next[field];
        return next;
      });
    }
  };
  function changePages(pages: readonly PageRow[]) {
    change({ pages }, 'pages');
    // The problems of the rows that stand as they were stay marked.
    const same = new Set(form.pages.filter((row) => pages.includes(row)).map(({ key }) => key));
    setRowErrors((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([key]) => same.has(key))),
    );
  }

  function messageFor(field: FormField, code: FieldCode): string {
    if (field === 'alt' && code === 'required') return t('error.alt-required');
    if (field.startsWith('art.')) {
      const description = field.endsWith('.description');
      if (code === 'required') {
        const beside = description && form.look === 'picture-text';
        return t(
          beside
            ? 'error.art-description-required'
            : description
              ? 'error.description-required'
              : 'error.picture-required',
        );
      }
      // Of the whole: too many languages, or all the descriptions together.
      if (code === 'too-large') return t('error.art-too-large');
      return t(`error.${code}`, { max: DESCRIPTION_MAX });
    }
    if (field === 'pictureRef' && code === 'required') return t('error.picture-required');
    if (field === 'description' && code === 'required') return t('error.description-required');
    if (field === 'linkPath' && code === 'path') return t('error.link-path');
    if (field === 'ctaPath' && code === 'path') return t('error.cta-path');
    if (field === 'offer' && form.layout === 'sign-up') {
      return t(
        code === 'gone'
          ? 'error.sign-up-offer-gone'
          : code === 'no-cap'
            ? 'error.no-cap'
            : 'error.sign-up-offer',
      );
    }
    if (field === 'offer') {
      return t(form.offer?.kind === 'product-special' ? 'error.offer-product' : 'error.offer');
    }
    if (field.startsWith('benefit') && code === 'duplicate') return t('error.benefit-duplicate');
    if (field === 'trigger') return t('error.trigger');
    if (field === 'pages' && code === 'count') return t('error.pages-count', { max: MAX_PAGES });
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
    if (!editable || inFlight.current || uploads > 0) return;
    setProblem(null);
    const checked = validate(sent, zone);
    if (hasErrors(checked)) {
      failWith(checked.fields, checked.rows);
      return;
    }
    setErrors({});
    setRowErrors({});
    const body = requestOf(sent, zone, creating);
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
    const checked = validate(sent, zone);
    if (hasErrors(checked)) {
      failWith(checked.fields, checked.rows, t('error.preview'));
      return;
    }
    setErrors({});
    setRowErrors({});
    setPreviewing(formSubject(sent, zone, detail));
  }
  function previewRefused(problems: readonly { readonly path: string; readonly code: string }[]) {
    setPreviewing(null);
    const mapped = mapProblems(form, problems);
    failWith(mapped.fields, mapped.rows, t('error.preview'));
  }

  function discard() {
    setForm(baseline);
    setResets((n) => n + 1);
    setErrors({});
    setRowErrors({});
    setProblem(null);
  }

  /** A version was copied into the draft (never while the form has changes): the form shows it. */
  function restored(next: PopupDetail, from: number) {
    const same = formOf(next, zone);
    setDetail(next);
    setBaseline(same);
    setForm(same);
    setResets((n) => n + 1);
    setErrors({});
    setRowErrors({});
    setProblem(null);
    toast.success(t('restored', { from, version: next.draft?.versionNo ?? 0 }));
  }

  const status = detail?.status ?? null;
  const everLive =
    detail !== null &&
    (detail.live !== null || detail.versions.some((version) => version.approvedAt !== null));
  const hasVersions = detail !== null && detail.versions.length > 0;
  const sections: readonly EditorSection[] = [
    ...FORM_SECTIONS,
    ...(detail === null ? [] : (['performance'] as const)),
    ...(hasVersions ? (['versions'] as const) : []),
  ];
  const states = sectionStates({ fields: errors, rows: rowErrors }, validate(sent, zone));
  const section = { form, baseline, errorOf, change };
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
              {status === 'live' ? <HiddenByCampaignBadge value={campaigns} /> : null}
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
            categories={categories}
            marketId={pictures.marketId}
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
      {archived ? null : (
        <CampaignDatesNote kind="POPUP" value={campaigns} zone={zone} canOpen={canOpenCampaigns} />
      )}
      {detail !== null && detail.pending && !archived ? (
        <Banner tone="info" title={t('pending-title')}>
          {t('pending-body')}
        </Banner>
      ) : null}
      {detail?.signUpForms === false && !archived && form.layout === 'sign-up' ? (
        <Banner tone="attention" title={t('sign-up-off-title')}>
          {t(detail.live === null ? 'sign-up-off-body' : 'sign-up-off-live')}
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
      {detail !== null && detail.attention.includes('sign-up-without-offer') ? (
        <Banner tone="attention" title={t('without-offer-title')}>
          {t('without-offer-body')}
        </Banner>
      ) : null}
      {offerChanged && !dirty && !archived ? (
        <Banner tone="attention" title={t('offer-changed-title')}>
          <span className="flex flex-col items-start gap-3">
            {t('offer-changed-body')}
            {editable ? (
              <Button variant="secondary" loading={pending} onClick={() => void save()}>
                {t('offer-changed-action')}
              </Button>
            ) : null}
          </span>
        </Banner>
      ) : null}
      {detail !== null && detail.attention.includes('offer-extended') ? (
        <Banner tone="attention" title={t('offer-extended-title')}>
          <span className="flex flex-col items-start gap-3">
            {t(
              detail.draft === null
                ? 'offer-extended-body'
                : detail.draft.endsWithOffer
                  ? 'offer-extended-draft'
                  : 'offer-extended-own-end',
            )}
            {editable && detail.draft === null && !dirty ? (
              <Button variant="secondary" loading={pending} onClick={() => void save()}>
                {t('offer-extended-action')}
              </Button>
            ) : null}
          </span>
        </Banner>
      ) : null}
      {detail !== null && detail.attention.includes('no-translation') ? (
        <Banner tone="attention" title={t('no-translation-title')}>
          {t('no-translation-body')}
        </Banner>
      ) : null}
      <BlockedWordsWarning
        places={[...new Set(detail?.blockedFields.map(fieldKeyOf))].map((key) => tblocked(key))}
      />
      {!gates.edit ? <Banner tone="info">{t('read-only')}</Banner> : null}
      {gates.edit && archived ? <Banner tone="info">{t('archived')}</Banner> : null}
      {creating && gates.edit ? <Banner tone="info">{t('new-note')}</Banner> : null}
      <div className="grid min-w-0 gap-x-6 gap-y-2 lg:grid-cols-[12rem_minmax(0,1fr)] lg:items-start">
        <PopupSectionNav sections={sections} states={states} />
        <form
          ref={formRef}
          aria-label={t('form')}
          noValidate
          onSubmit={(event) => void save(event)}
          className="flex min-w-0 flex-col gap-4"
        >
          {problem === null ? null : <Banner tone="critical">{problem.text}</Banner>}
          <PopupContentSection
            {...section}
            categories={categories}
            disabled={!editable}
            pictures={{
              ...pictures,
              csrfToken,
              zone,
              uploading: (by) => setUploads((now) => now + by),
            }}
            translations={
              // Read again after each save, approval and restore. An archived popup has no words left
              // to translate.
              archived ? null : (
                <PopupTranslationsLine
                  key={`${detail?.updatedAt}|${detail?.status}`}
                  popupId={detail?.id ?? null}
                  canTranslate={canTranslate}
                  everApproved={everLive}
                  otherWords={dirty || (everLive && detail?.draft != null)}
                  csrfToken={csrfToken}
                />
              )
            }
          />
          <fieldset disabled={!editable} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
            <EditorCard section="offer" title={t('section.offer')}>
              <PopupOfferFields
                offer={form.offer}
                offers={offers}
                zone={zone}
                disabled={!editable}
                error={errorOf('offer')}
                signUp={form.layout === 'sign-up'}
                changed={offerChanged && !dirty}
                onChange={(offer) => change({ offer }, 'offer')}
              />
            </EditorCard>
            <PopupWhereSection
              {...section}
              rowErrors={rowErrors}
              disabled={!editable}
              categories={categories}
              csrfToken={csrfToken}
              changePages={changePages}
            />
            <PopupTimingSection
              key={resets}
              {...section}
              zone={zone}
              offer={offer}
              endsAt={sent.endsAt}
            />
            <PopupOrderSection
              {...section}
              popupId={detail?.id ?? null}
              revision={`${detail?.updatedAt}|${detail === null ? '' : currentVersion(detail)?.versionNo}`}
              zone={zone}
              disabled={!editable}
            />
          </fieldset>
          {detail === null ? null : <PopupPerformance popupId={detail.id} everLive={everLive} />}
          {hasVersions ? (
            <PopupVersions
              popup={detail}
              canRestore={editable}
              unsaved={dirty}
              csrfToken={csrfToken}
              zone={zone}
              onPreview={(row) => setPreviewing(versionSubject(detail, row))}
              onRestored={restored}
            />
          ) : null}
          {editable ? (
            <FormSaveBar
              dirty={dirty}
              saving={pending || uploads > 0}
              saveLabel={t('save')}
              note={t('approval-note')}
              {...(creating ? { emptySummary: t('bar-new') } : {})}
              onDiscard={discard}
            />
          ) : null}
          {leaveGuard}
        </form>
      </div>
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
