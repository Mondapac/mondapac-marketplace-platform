'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  Menu,
  PageHeader,
  Tabs,
  tabIdOf,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useRef, useState } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { shortInstantInZone } from '../../shared/format.ts';
import { partsText } from '../../shared/intl.ts';
import { BlockedWordsWarning } from '../blocked-words-warning.tsx';
import { useCampaignsOfMany, useContentCampaigns } from '../campaign-dates/campaign-notes.tsx';
import { isHidden } from '../campaign-dates/content-campaigns.ts';
import { useDocumentCommand } from '../document-command.ts';
import { AddFromDialog } from './add-from-dialog.tsx';
import { DisplayForm } from './display-form.tsx';
import { SlidePanel } from './slide-panel.tsx';
import { SlideRows } from './slide-rows.tsx';
import {
  ArchiveSliderDialog,
  CopyToMarketDialog,
  CreateSliderDialog,
  PauseSliderDialog,
  RenameSliderDialog,
  SliderDialog,
  isStale,
  problemText,
} from './slider-dialogs.tsx';
import {
  addSlides,
  cleaned,
  copyOfSlide,
  mapProblems,
  newSlide,
  orderSlides,
  patchSlide,
  placeOf,
  removeSlide,
  sameDocument,
  validate,
  withLiveState,
  type SliderErrors,
} from './slider-document.ts';
import { SliderHistory } from './slider-history.tsx';
import { SliderPagePreview } from './slider-page-preview.tsx';
import { SliderPreview } from './slider-preview.tsx';
import { pictureUrlOf, slideName, type SliderTools, type SliderTranslate } from './slider-tools.ts';
import {
  SLIDERS_PATH,
  sliderApiPath,
  type PlaceProblem,
  type Slide,
  type SliderDocument,
  type SliderGates,
  type SliderLimits,
  type SliderVersion,
  type SliderView,
} from './slider-types.ts';
import { SliderPerformance } from './slider-performance.tsx';
import { SliderStatusBadges } from './sliders-list.tsx';
import { useSlideFacts } from './use-slide-facts.ts';

const TABS = ['slides', 'display', 'performance', 'history'] as const;
type Tab = (typeof TABS)[number];
type Dialogue =
  | 'publish'
  | 'submit'
  | 'rename'
  | 'copy'
  | 'to-market'
  | 'pause'
  | 'resume'
  | 'archive'
  | 'add-from'
  | { readonly restore: SliderVersion }
  | null;

/** How close to the version limit the editor starts to say so. */
const VERSIONS_LEFT_WARNING = 50;

/**
 * One slider as a draft: its slides, how it is displayed and its history; Preview slider and
 * Preview page each open a window.
 * Save draft keeps the working copy and Publish puts it on the site as a whole. Only a slide's
 * switch and Pause act at once. Without the edit key everything is shown, not changed.
 */
export function SliderEditor({
  view: initial,
  gates,
  csrfToken,
  zone,
  marketZone = zone,
  marketId,
  canOpenCampaigns = false,
}: {
  readonly view: SliderView;
  readonly gates: SliderGates;
  readonly csrfToken: string;
  readonly zone: string;
  /** The Market's zone: a weekly slide's hours (PR 3.1). */
  readonly marketZone?: string;
  readonly marketId: string;
  /** The signed-in admin may open the page of a marketing campaign. */
  readonly canOpenCampaigns?: boolean;
}) {
  const t = useTranslations('content.sliders');
  const locale = useLocale();
  const router = useRouter();
  const command = useDocumentCommand<SliderView>(csrfToken);
  const switching = useDocumentCommand<SliderView>(csrfToken);
  const [view, setView] = useState(initial);
  const baseline = view.draft.document;
  const [draft, setDraft] = useState<SliderDocument>(baseline);
  const [errors, setErrors] = useState<SliderErrors>({});
  const [tab, setTab] = useState<Tab>('slides');
  const [dialog, setDialog] = useState<Dialogue>(null);
  /** The open preview window and the slide it starts on (null: the first one buyers get). */
  const [preview, setPreview] = useState<{ readonly first: string | null } | null>(null);
  const [pagePreview, setPagePreview] = useState(false);
  const [panel, setPanel] = useState<{ readonly id: string; readonly link: boolean } | null>(null);
  const [refusedSwitch, setRefusedSwitch] = useState<string | null>(null);
  const [uploaded] = useState(() => new Map<string, string>());
  const [uploads, setUploads] = useState(0);
  const panelId = useId();
  const slidesBox = useRef<HTMLDivElement>(null);

  const { limits } = view.choices;
  const { canEdit, canPublish, canPause } = gates;
  const facts = useSlideFacts(draft, view, gates, csrfToken);
  // Of the slides as saved: one just added is in no campaign yet.
  const savedSlides = useMemo(
    () =>
      [...view.draft.document.slides, ...(view.published?.document.slides ?? [])].map(
        ({ id }) => id,
      ),
    [view],
  );
  const campaignsOf = useCampaignsOfMany(useContentCampaigns('SLIDE'), savedSlides);
  // A picture on its way is a change too: a save now would leave it out.
  const dirty = uploads > 0 || !sameDocument(draft, baseline);
  const leave = useEditorLeaveGuard(dirty, view.name);
  const { problem } = command;
  const tools: SliderTools = {
    facts,
    limits,
    disabled: !canEdit || command.pending,
    csrfToken,
    zone,
    marketZone,
    canPickStores: gates.canPickStores,
    canPickBrands: gates.canPickBrands,
    canPickPromotions: gates.canPickPromotions,
    campaignsOf,
    canOpenCampaigns,
    offers: view.offers ?? {},
    pictureUrl: (ref) => pictureUrlOf(ref, uploaded, marketId),
    phonePictureUrl: (ref) => pictureUrlOf(ref, uploaded, marketId, 'mobile-small'),
    remember: (ref, preview) => void uploaded.set(ref, preview),
    uploading: (by) => setUploads((now) => now + by),
  };
  const paused = view.pausedAt !== null;
  const room = Math.max(0, limits.slides - draft.slides.length);
  const openIndex = draft.slides.findIndex(({ id }) => id === panel?.id);
  const open = draft.slides[openIndex];

  /** `next` from the newest draft: an upload ends after other edits. */
  const change = (next: (now: SliderDocument) => SliderDocument) => {
    setDraft(next);
    setErrors({});
  };
  const openSlide = (id: string, at?: 'link') => setPanel({ id, link: at === 'link' });
  const add = (slides: readonly Slide[], after?: string) =>
    change((now) => addSlides(now, slides, after));
  const removal = useConfirmRemove();
  const askRemove = (slide: Slide) =>
    removal.ask({
      what: { name: slideName(slide, draft.slides.indexOf(slide), t) },
      effect: 'publish',
      undo: true,
      onConfirm: () => remove(slide),
    });
  const remove = (slide: Slide) => {
    const above = draft.slides[draft.slides.findIndex(({ id }) => id === slide.id) - 1]?.id ?? null;
    const wasFallback = draft.fallbackSlideId === slide.id;
    change((now) => removeSlide(now, slide.id));
    slidesBox.current?.querySelector<HTMLElement>('[data-empty-focus]')?.focus();
    // Back to its place, in the draft as it is by then.
    const putBack = (now: SliderDocument): SliderDocument => {
      if (now.slides.some(({ id }) => id === slide.id)) return now;
      const next = addSlides(now, [slide], above);
      return wasFallback && now.fallbackSlideId === null
        ? { ...next, fallbackSlideId: slide.id }
        : next;
    };
    toast.success(t('rows.removed'), {
      action: { label: t('rows.undo'), onClick: () => change(putBack) },
    });
  };
  /** Opens the slide a problem is in, where its message shows. */
  const reveal = (document: SliderDocument, path: string) => {
    const { index, field } = placeOf(path);
    setTab(index === null && path !== 'slides' ? 'display' : 'slides');
    const slide = index === null ? undefined : document.slides[index];
    if (slide !== undefined) openSlide(slide.id, field.startsWith('target') ? 'link' : undefined);
  };
  const refuse = (document: SliderDocument, found: SliderErrors) => {
    setErrors(found);
    const [first] = Object.keys(found);
    if (first !== undefined) reveal(document, first);
  };

  function adopt(next: SliderView) {
    setView(next);
    setDraft(next.draft.document);
    setErrors({});
  }

  async function save() {
    if (uploads > 0) return;
    command.reset();
    const document = cleaned(draft);
    const found = validate(document, limits);
    if (Object.keys(found).length > 0) {
      refuse(document, found);
      return;
    }
    const result = await command.run('PUT', `${sliderApiPath(view.id)}/draft`, {
      expectedVersion: view.version,
      document,
    });
    if (result === null) return;
    if (!result.ok) {
      if (result.problem.code === 'validation.failed') {
        refuse(document, mapProblems(result.problem.fields));
      }
      return;
    }
    adopt(result.view);
    toast.success(t('saved'));
  }

  async function send(
    path: 'publish' | 'submit' | 'restore',
    done: string,
    body: Record<string, unknown> = {},
  ) {
    const result = await command.run('POST', `${sliderApiPath(view.id)}/${path}`, {
      expectedVersion: view.version,
      ...body,
    });
    if (result === null || !result.ok) return;
    adopt(result.view);
    toast.success(done);
    setDialog(null);
  }

  /** Acts on the site at once and leaves the draft, saved or not, as it is. */
  async function switchSlide(id: string, on: boolean, undo = true) {
    setRefusedSwitch(null);
    const slide = `${sliderApiPath(view.id)}/slides/${id}`;
    const result = await switching.run('POST', on ? `${slide}/turn-on` : `${slide}/turn-off`, {});
    if (result === null) return;
    if (!result.ok) {
      setRefusedSwitch(id);
      return;
    }
    setView((now) => withLiveState(now, result.view));
    // Undo asks for the other key: turning on needs the publish key, turning off the pause key.
    const mayUndo = undo && (on ? canPause : canPublish);
    toast.success(
      t('rows.switched'),
      mayUndo
        ? { action: { label: t('rows.undo'), onClick: () => void switchSlide(id, !on, false) } }
        : undefined,
    );
  }

  const show = (next: Dialogue) => {
    command.reset();
    setDialog(next);
  };
  const close = () => show(null);

  const blocker = dirty
    ? t('publish.save-first')
    : view.missing.length > 0
      ? t('publish.incomplete')
      : !view.hasDraftChanges
        ? t('publish.nothing')
        : null;
  const submitBlocker = blocker ?? (view.submitted === null ? null : t('submit.already'));
  const incomplete =
    problem?.code === 'storefront.slider-incomplete'
      ? problem.fields.map((field) => ({ ...field, path: field.path.replace(/^document\.?/u, '') }))
      : [];
  const versionsLeft = limits.versions - view.version;
  // Live slides may be hidden by a campaign: without that answer their number is not known.
  const liveKnown = paused || savedSlides.every((id) => campaignsOf(id) !== 'failed');
  const liveCount = Object.entries(view.slides).filter(
    ([id, { site }]) => site === 'live' && !isHidden(campaignsOf(id)),
  ).length;
  const saveFirst = dirty ? { disabled: true, reason: t('save-first') } : {};
  const isLive = view.published !== null && !paused;

  const mainAction = canPublish ? 'publish' : canEdit ? 'submit' : null;
  const mainBlocker = canPublish ? blocker : submitBlocker;

  return (
    <div className="flex flex-col gap-4">
      {leave}
      {removal.dialog}
      <div>
        <BackLink href={SLIDERS_PATH} label={t('back')} />
        <PageHeader
          title={view.name}
          badges={<SliderStatusBadges status={view.status} submitted={view.submitted !== null} />}
          actions={
            <>
              {/* Narrower on a phone, so the buttons stay on one row. */}
              <Button
                variant="secondary"
                className="max-sm:px-2.5"
                onClick={() => setPreview({ first: null })}
              >
                {t('preview.open')}
              </Button>
              {gates.canPreviewPage ? (
                <Button
                  variant="secondary"
                  className="max-sm:px-2.5"
                  onClick={() => setPagePreview(true)}
                >
                  {t('page-preview.open')}
                </Button>
              ) : null}
              {isLive && canPause ? (
                <Button variant="secondary" className="max-sm:px-2.5" onClick={() => show('pause')}>
                  {t('pause.action')}
                </Button>
              ) : null}
              {paused && canPublish ? (
                <Button
                  variant="secondary"
                  className="max-sm:px-2.5"
                  onClick={() => show('resume')}
                >
                  {t('resume.action')}
                </Button>
              ) : null}
              {canEdit ? (
                <Menu
                  label={t('more')}
                  items={[
                    { id: 'rename', label: t('list.rename'), onSelect: () => show('rename') },
                    {
                      id: 'copy',
                      label: t('list.copy'),
                      // A copy starts from the saved draft.
                      ...saveFirst,
                      onSelect: () => show('copy'),
                    },
                    {
                      id: 'to-market',
                      label: t('list.to-market'),
                      // The file holds the saved draft.
                      ...saveFirst,
                      onSelect: () => show('to-market'),
                    },
                    {
                      id: 'archive',
                      label: t('list.archive'),
                      tone: 'critical',
                      ...(isLive
                        ? { disabled: true, reason: t('archive.pause-first') }
                        : saveFirst),
                      onSelect: () => show('archive'),
                    },
                  ]}
                />
              ) : null}
              {mainAction === null ? null : (
                <Button
                  className="max-sm:px-2.5"
                  softDisabled={mainBlocker !== null}
                  disabled={command.pending}
                  aria-describedby={mainBlocker === null ? undefined : 'slider-publish-hint'}
                  title={mainBlocker ?? undefined}
                  onClick={() => {
                    if (mainBlocker === null) show(mainAction);
                  }}
                >
                  {t(`${mainAction}.action`)}
                </Button>
              )}
            </>
          }
        />
      </div>
      {mainBlocker === null ? null : (
        <p id="slider-publish-hint" className="sr-only">
          {mainBlocker}
        </p>
      )}
      {canEdit ? null : <Banner tone="info">{t('read-only')}</Banner>}
      {paused ? <Banner tone="attention">{t('pause.note')}</Banner> : null}
      {canEdit && versionsLeft <= VERSIONS_LEFT_WARNING ? (
        <Banner tone="attention">
          {t('versions.almost-full', { left: Math.max(0, versionsLeft) })}
        </Banner>
      ) : null}
      {problem !== null && dialog === null && problem.code !== 'validation.failed' ? (
        <Banner tone="critical">
          {problemText(problem, t)}
          {isStale(problem) ? (
            <>
              {' '}
              <Button variant="link" onClick={() => router.refresh()}>
                {t('reload')}
              </Button>
            </>
          ) : null}
        </Banner>
      ) : null}
      {Object.keys(errors).length === 0 ? null : (
        <Banner tone="critical" title={t('error.fields')}>
          <Places
            document={draft}
            places={Object.entries(errors).map(([path, code]) => ({ path, code }))}
            textOf={(code) =>
              t(`error.${code === 'too-long' ? 'too-long-short' : (code as 'invalid')}`)
            }
            onOpen={(path) => reveal(draft, path)}
          />
        </Banner>
      )}
      {!dirty && view.missing.length > 0 && draft.slides.length > 0 ? (
        <Banner tone="info" title={t('missing.title')}>
          <Places
            document={baseline}
            places={view.missing}
            textOf={(code, path) => missingText(code, path, t, baseline, view.choices.limits)}
            onOpen={(path) => reveal(baseline, path)}
          />
        </Banner>
      ) : null}
      <SliderWarnings view={view} zone={zone} />
      <BlockedWordsWarning
        places={view.blockedFields.map((path) => placeText(baseline, path, t, locale))}
      />
      <Tabs
        label={t('tabs.label')}
        items={TABS.map((id) => ({ id, label: t(`tabs.${id}`) }))}
        activeId={tab}
        panelId={panelId}
        onSelect={(id) => setTab(id as Tab)}
      />
      <form
        noValidate
        id={panelId}
        role="tabpanel"
        aria-labelledby={tabIdOf(panelId, tab)}
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {tab === 'slides' ? (
          <Card>
            <div ref={slidesBox} className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="m-0 text-sm text-fg-muted">
                  {liveKnown
                    ? t('rows.count', { total: draft.slides.length, live: paused ? 0 : liveCount })
                    : t('rows.count-only', { total: draft.slides.length })}
                </p>
                {canEdit ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={tools.disabled || room === 0}
                      onClick={() => show('add-from')}
                    >
                      {t('add-from.open')}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      data-empty-focus
                      disabled={tools.disabled || room === 0}
                      onClick={() => {
                        const slide = newSlide();
                        add([slide]);
                        openSlide(slide.id);
                      }}
                    >
                      {t('rows.add')}
                    </Button>
                  </div>
                ) : null}
              </div>
              {room === 0 ? (
                <p className="m-0 text-sm text-fg-muted">
                  {t('rows.full', { max: limits.slides })}
                </p>
              ) : null}
              {draft.slides.length === 0 ? (
                <p className="m-0 text-sm text-fg-muted">{t('rows.empty')}</p>
              ) : (
                <SlideRows
                  document={draft}
                  view={view}
                  gates={gates}
                  tools={tools}
                  busy={switching.pending || command.pending}
                  problem={
                    refusedSwitch === null || switching.problem === null
                      ? null
                      : { id: refusedSwitch, text: problemText(switching.problem, t) }
                  }
                  emptyFocus={slidesBox}
                  actions={{
                    onOpen: openSlide,
                    onSwitch: (slide, on) => void switchSlide(slide.id, on),
                    onDuplicate: (slide) => add([copyOfSlide(slide)], slide.id),
                    onRemove: askRemove,
                    onFallback: (id) => change((now) => ({ ...now, fallbackSlideId: id })),
                    onOrder: (ids) => change((now) => orderSlides(now, ids)),
                  }}
                />
              )}
              <p className="m-0 text-sm text-fg-muted">{t('rows.switch-note')}</p>
            </div>
          </Card>
        ) : tab === 'display' ? (
          <DisplayForm
            document={draft}
            tools={tools}
            errors={errors}
            seeAllLink={view.seeAllLink ?? null}
            onChange={(next) => change(() => next)}
          />
        ) : tab === 'performance' ? (
          <SliderPerformance view={view} />
        ) : (
          <SliderHistory
            view={view}
            zone={zone}
            canRestore={canEdit}
            blocked={dirty}
            onRestore={(restore) => show({ restore })}
          />
        )}
        {canEdit ? (
          <FormSaveBar
            dirty={dirty}
            saving={uploads > 0 || (command.pending && dialog === null)}
            saveLabel={t('save')}
            note={t('draft-note')}
            onDiscard={() => {
              change(() => baseline);
              command.reset();
            }}
          />
        ) : null}
      </form>
      {open === undefined ? null : (
        <SlidePanel
          slide={open}
          index={openIndex}
          height={draft.display.height}
          errors={errors}
          focusTarget={panel?.link === true}
          tools={tools}
          onChange={(patch) => change((now) => patchSlide(now, open.id, patch))}
          onPreview={() => setPreview({ first: open.id })}
          onClose={() => setPanel(null)}
        />
      )}
      {/* After the panel: from a slide's panel it opens over it. */}
      {preview === null ? null : (
        <SliderPreview
          name={view.name}
          document={draft}
          first={preview.first}
          tools={tools}
          isOn={(id) => view.slides[id]?.on ?? true}
          onClose={() => setPreview(null)}
        />
      )}
      {pagePreview ? (
        <SliderPagePreview
          slider={view}
          unsaved={dirty}
          csrfToken={csrfToken}
          onClose={() => setPagePreview(false)}
        />
      ) : null}
      {dialog === 'add-from' ? (
        <AddFromDialog
          sliderId={view.id}
          room={room}
          tools={tools}
          onClose={close}
          onAdd={(slides) => {
            add(slides);
            close();
          }}
        />
      ) : null}
      {dialog === 'publish' ? (
        <SliderDialog
          title={t('publish.title', { name: view.name })}
          confirm={t('publish.action')}
          pending={command.pending}
          problem={problem}
          onClose={close}
          onConfirm={() => void send('publish', t('publish.done'))}
        >
          <p className="m-0">{t(paused ? 'publish.body-paused' : 'publish.body')}</p>
          {incomplete.length === 0 ? null : (
            <Places
              document={baseline}
              places={incomplete}
              textOf={(code, path) => missingText(code, path, t, baseline, view.choices.limits)}
              onOpen={(path) => {
                close();
                reveal(baseline, path);
              }}
            />
          )}
        </SliderDialog>
      ) : null}
      {dialog === 'submit' ? (
        <SliderDialog
          title={t('submit.title')}
          confirm={t('submit.action')}
          pending={command.pending}
          problem={problem}
          onClose={close}
          onConfirm={() => void send('submit', t('submit.done'))}
        >
          <p className="m-0">{t('submit.body')}</p>
        </SliderDialog>
      ) : null}
      {dialog !== null && typeof dialog === 'object' ? (
        <SliderDialog
          destructive
          title={t('versions.restore-title', { n: dialog.restore.version })}
          confirm={t('versions.restore')}
          pending={command.pending}
          problem={problem}
          onClose={close}
          onConfirm={() =>
            void send('restore', t('versions.restored', { n: dialog.restore.version }), {
              version: dialog.restore.version,
            })
          }
        >
          <p className="m-0">{t('versions.restore-body')}</p>
        </SliderDialog>
      ) : null}
      {dialog === 'to-market' ? (
        <CopyToMarketDialog slider={view} document={view.draft.document} onClose={close} />
      ) : null}
      {dialog === 'copy' ? (
        <CreateSliderDialog source={view} sliders={[]} csrfToken={csrfToken} onClose={close} />
      ) : null}
      {dialog === 'rename' ? (
        <RenameSliderDialog
          slider={view}
          csrfToken={csrfToken}
          onClose={close}
          onDone={(name) => {
            setView({ ...view, name });
            toast.success(t('rename.done'));
            close();
          }}
        />
      ) : null}
      {dialog === 'pause' || dialog === 'resume' ? (
        <PauseSliderDialog
          slider={view}
          resume={dialog === 'resume'}
          csrfToken={csrfToken}
          onClose={close}
          onDone={(next) => {
            setView((now) => withLiveState(now, next));
            toast.success(t(`${dialog}.done`));
            close();
          }}
        />
      ) : null}
      {dialog === 'archive' ? (
        <ArchiveSliderDialog
          slider={view}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => {
            toast.success(t('archive.done'));
            router.push(SLIDERS_PATH);
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * What the published slider needs an admin for (slider PR 4.2), worked out by the API on every
 * read; the bell rings once for each new one while a page shows the slider.
 */
function SliderWarnings({ view, zone }: { readonly view: SliderView; readonly zone: string }) {
  const t = useTranslations('content.sliders');
  const locale = useLocale();
  if (view.warnings.length === 0) return null;
  const slides = view.published?.document.slides ?? [];
  const nameOf = (slideId: string) => {
    const index = slides.findIndex((slide) => slide.id === slideId);
    return index < 0 ? t('slide.unnamed', { n: 1 }) : slideName(slides[index]!, index, t);
  };
  return (
    <Banner tone="attention" title={t('warnings.title')}>
      <ul className="m-0 list-disc ps-5">
        {view.warnings.map((warning) => (
          <li
            key={
              warning.code === 'no-live-slide' ? warning.code : `${warning.code}:${warning.slideId}`
            }
          >
            {warning.code === 'no-live-slide'
              ? t('warnings.no-live-slide')
              : warning.code !== 'ending-soon'
                ? t(`warnings.${warning.code}`, { slide: nameOf(warning.slideId) })
                : t('warnings.ending-soon', {
                    slide: nameOf(warning.slideId),
                    at: shortInstantInZone(warning.endsAt, locale, zone, true),
                  })}
          </li>
        ))}
      </ul>
    </Banner>
  );
}

function Places({
  document,
  places,
  textOf,
  onOpen,
}: {
  readonly document: SliderDocument;
  readonly places: readonly PlaceProblem[];
  readonly textOf: (code: string, path: string) => string;
  readonly onOpen: (path: string) => void;
}) {
  const t = useTranslations('content.sliders');
  const locale = useLocale();
  return (
    <ul className="m-0 list-disc ps-5">
      {places.map(({ path, code }) => (
        <li key={`${path}:${code}`}>
          <Button
            type="button"
            variant="link"
            className="text-start"
            onClick={() => onOpen(path)}
          >{`${placeText(document, path, t, locale)}: ${textOf(code, path)}`}</Button>
        </li>
      ))}
    </ul>
  );
}

/** The fields a path may name, by the start of the place inside the slide. */
const FIELDS = [
  ['picture', 'picture.title'],
  ['label', 'slide.label'],
  ['headline', 'slide.headline'],
  ['text', 'slide.text'],
  ['buttonLabel', 'slide.buttonLabel'],
  ['target', 'opens.title'],
  ['when', 'when.title'],
] as const;

/** A place of the document in the admin's own names: "Lamb and beef › Headline". */
function placeText(
  document: SliderDocument,
  path: string,
  t: SliderTranslate,
  locale: string,
): string {
  const { index, field } = placeOf(path);
  const slide = index === null ? undefined : document.slides[index];
  if (slide === undefined || index === null) {
    return t(path.startsWith('slides') || path === '' ? 'tabs.slides' : 'tabs.display');
  }
  const name = FIELDS.find(([start]) => field === start || field.startsWith(`${start}.`));
  return partsText(
    [slideName(slide, index, t), ...(name === undefined ? [] : [t(name[1])])],
    locale,
    ' › ',
  );
}

const LINK_CODES = [
  'page-not-live',
  'category-hidden',
  'product-not-live',
  'seller-not-live',
  'brand-not-live',
] as const;

/** What a place still needs before a publish. */
function missingText(
  code: string,
  path: string,
  t: SliderTranslate,
  document: SliderDocument,
  limits: SliderLimits,
): string {
  if (code === 'too-many-live') {
    return t('missing.too-many-live', {
      max: document.view === 'cards' ? limits.liveCards : limits.live,
    });
  }
  if (code === 'too-few') return t('missing.too-few', { min: limits.minCards });
  if (code === 'claims-certification') return t('missing.claims-certification');
  const link = LINK_CODES.find((known) => known === code);
  if (link !== undefined) return t(`link.${link}`);
  if (path === 'slides') return t('missing.slides');
  if (path.endsWith('.alt')) return t('missing.alt');
  if (path.endsWith('.picture')) return t('missing.picture');
  if (path.endsWith('.headline')) return t('missing.headline');
  if (code === 'offer-product') return t('missing.offer-product');
  if (code === 'offer-missing' || code === 'offer-ended') return t(`missing.${code}`);
  if (path.endsWith('.target')) return t('missing.target');
  return t('missing.other');
}
