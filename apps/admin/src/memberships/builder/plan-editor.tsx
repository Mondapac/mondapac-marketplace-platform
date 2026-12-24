'use client';

import {
  BackLink,
  Banner,
  Button,
  PageHeader,
  SettingsViewOnlyBanner,
  Tabs,
  tabIdOf,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { dayInZone } from '../../shared/format.ts';
import { EstimateCard } from './estimate-card.tsx';
import { PlanScheduleBanner } from './plan-schedule-banner.tsx';
import { PublishDialog } from './publish-dialog.tsx';
import { VersionsDialog } from './versions-dialog.tsx';
import { errorCounts, PLAN_TABS, tabOfParam, tabOfPath, type PlanTab } from './draft-form.ts';
import {
  AudiencePart,
  BenefitsPart,
  DetailsPart,
  LifeCyclePart,
  PlanBadges,
  ReviewPart,
  WaysInPart,
} from './plan-parts.tsx';
import {
  isStaleDraft,
  programHref,
  type BuilderPlan,
  type PlanSchedule,
  type LanguageOption,
  type Library,
  type Program,
  type RefLists,
} from './types.ts';
import { usePieceText } from './use-piece-text.ts';
import { usePlanDraft } from './use-plan-draft.ts';
import { useTab } from './use-tab.ts';

const PANEL_ID = 'plan-editor';

/**
 * One plan's page: its draft through six tabs, saved as a whole. A plan without a draft shows its
 * live version, and the first save makes the draft. Nothing typed here reaches a member before
 * Publish, which takes the saved draft and needs the manage key. Without the draft key, or for a retired plan, every tab is
 * read-only.
 */
export function PlanEditor({
  program,
  plan: initial,
  library,
  refs,
  languages,
  canEdit,
  canPublish,
  schedule,
  csrfToken,
  zone,
  initialTab,
}: {
  readonly program: Program;
  readonly plan: BuilderPlan;
  readonly library: Library;
  readonly refs: RefLists;
  /** The Market's languages. */
  readonly languages: readonly LanguageOption[];
  readonly canEdit: boolean;
  readonly canPublish: boolean;
  /** The plan's open schedule, when it could be read. */
  readonly schedule: PlanSchedule | null;
  readonly csrfToken: string;
  readonly zone: string;
  /** The `?tab=` of the address the page was opened with. */
  readonly initialTab: string | null;
}) {
  const t = useTranslations('memberships.builder');
  const te = useTranslations('memberships.error');
  const locale = useLocale();
  const text = usePieceText(library, refs);
  const draft = usePlanDraft(initial, library, csrfToken);
  const { plan, form, issues } = draft;
  const [tab, setTab] = useTab(initialTab, tabOfParam);
  const [open, setOpen] = useState<'publish' | 'versions' | null>(null);
  const [focusAsk, setFocusAsk] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const retired = plan.retiredAt !== null || program.status === 'retired';
  const editable = canEdit && !retired;
  const leaveGuard = useEditorLeaveGuard(draft.dirty && editable, plan.name);
  const mistakes = errorCounts(issues);

  // After a save that found mistakes: the first field that has one, else its tab.
  useEffect(() => {
    if (focusAsk === 0) return;
    const field = panel.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (field ?? document.getElementById(tabIdOf(PANEL_ID, tab)))?.focus();
    // Only when a save asks for it.
  }, [focusAsk]);
  useEffect(() => {
    if (draft.problem !== null && issues.size === 0) alert.current?.focus();
  }, [draft.problem]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editable || draft.pending) return;
    const outcome = await draft.save();
    if (outcome === 'saved') toast.success(t('saved'));
    else if (outcome !== 'refused') {
      const wrong = new Set([...outcome.keys()].map(tabOfPath));
      const first = PLAN_TABS.find((each) => wrong.has(each));
      if (first !== undefined) setTab(first);
      setFocusAsk((n) => n + 1);
    }
  }

  const part = {
    form,
    set: draft.set,
    library,
    audience: program.audience,
    text,
    refs,
    issues,
    disabled: !editable,
  };
  const next = PLAN_TABS[PLAN_TABS.indexOf(tab) + 1];
  const live =
    plan.live === null
      ? t('state.never-live')
      : t('state.live', {
          number: plan.live.number,
          date: dayInZone(plan.live.publishedAt, locale, zone),
        });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href={programHref(program.id)} label={program.name} />
        <PageHeader
          title={plan.name}
          badges={<PlanBadges plan={{ ...plan, hasDraft: plan.draft !== null }} />}
          actions={
            <>
              <Button variant="secondary" onClick={() => setOpen('versions')}>
                {t('versions.open')}
              </Button>
              {canPublish && !retired ? (
                <Button
                  disabled={plan.draft === null || draft.dirty || draft.pending}
                  onClick={() => setOpen('publish')}
                >
                  {t('publish.open')}
                </Button>
              ) : null}
            </>
          }
        />
      </div>
      {retired ? (
        <Banner tone="info">{t('retired')}</Banner>
      ) : canEdit ? null : (
        <SettingsViewOnlyBanner title={t('view-only.title')}>
          {t('view-only.body')}
        </SettingsViewOnlyBanner>
      )}
      {schedule === null ? null : (
        <PlanScheduleBanner
          planId={plan.id}
          schedule={schedule}
          zone={program.timeZone}
          canCancel={canPublish}
          csrfToken={csrfToken}
        />
      )}
      {isStaleDraft(plan) ? (
        <Banner tone="attention">
          {t('stale-basis', {
            basis: plan.draft?.basedOnNumber ?? 0,
            live: plan.live?.number ?? 0,
          })}
        </Banner>
      ) : null}
      {draft.problem === null ? null : (
        <div ref={alert} tabIndex={-1} className="outline-none">
          <Banner tone="critical">
            <p className="m-0">{te(draft.problem as 'draft-stale')}</p>
            {draft.problem === 'draft-stale' ? (
              <Button
                className="mt-2"
                variant="secondary"
                loading={draft.pending}
                onClick={() => void draft.reload()}
              >
                {t('load-latest')}
              </Button>
            ) : null}
          </Banner>
        </div>
      )}
      <form
        noValidate
        aria-label={plan.name}
        className="flex flex-col gap-4"
        onSubmit={(event) => void save(event)}
      >
        <Tabs
          label={t('parts')}
          panelId={PANEL_ID}
          activeId={tab}
          onSelect={(id) => setTab(id as PlanTab)}
          items={PLAN_TABS.map((id) => {
            const count = mistakes[id] ?? 0;
            return {
              id,
              label: t(`tab.${id}`),
              ...(count > 0
                ? {
                    mark: { kind: 'errors' as const, count },
                    srHint: t('tab-errors', { count }),
                  }
                : editable && draft.changed.includes(id)
                  ? { mark: { kind: 'dirty' as const }, srHint: t('tab-dirty') }
                  : {}),
            };
          })}
        />
        <div
          ref={panel}
          id={PANEL_ID}
          role="tabpanel"
          aria-labelledby={tabIdOf(PANEL_ID, tab)}
          className="rounded-lg border border-line bg-surface p-4 sm:p-5"
        >
          {tab === 'details' ? <DetailsPart {...part} plan={plan} languages={languages} /> : null}
          {tab === 'audience' ? <AudiencePart {...part} /> : null}
          {tab === 'ways-in' ? <WaysInPart {...part} isDefault={plan.isDefault} /> : null}
          {tab === 'benefits' ? <BenefitsPart {...part} /> : null}
          {tab === 'life-cycle' ? <LifeCyclePart {...part} /> : null}
          {tab === 'review' ? (
            <ReviewPart
              content={draft.content}
              library={library}
              audience={program.audience}
              text={text}
              isDefault={plan.isDefault}
              languages={languages}
              disabled={!editable}
              onOpen={setTab}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {draft.dirty ? null : (
            <p className="m-0 text-sm text-fg-muted">
              {plan.draft === null ? t('state.no-draft', { live }) : t('state.draft', { live })}
            </p>
          )}
          {next === undefined ? null : (
            <Button variant="secondary" onClick={() => setTab(next)}>
              {t('next', { part: t(`tab.${next}`) })}
            </Button>
          )}
        </div>
        {editable ? (
          <FormSaveBar
            dirty={draft.dirty}
            saving={draft.pending}
            saveLabel={t('save')}
            onDiscard={draft.discard}
          />
        ) : null}
      </form>
      {tab === 'review' ? (
        <EstimateCard
          planId={plan.id}
          audience={program.audience}
          currency={library.currency}
          text={text}
          dirty={draft.dirty}
          csrfToken={csrfToken}
        />
      ) : null}
      {open === 'publish' ? (
        <PublishDialog
          program={program}
          plan={plan}
          library={library}
          text={text}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open === 'versions' ? (
        <VersionsDialog
          plan={plan}
          library={library}
          text={text}
          zone={zone}
          canRestore={editable && !draft.dirty}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {leaveGuard}
    </div>
  );
}
