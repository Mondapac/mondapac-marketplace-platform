'use client';

import {
  Banner,
  Button,
  CheckboxRow,
  Dialog,
  RadioGroup,
  Spinner,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { shortDateInZone } from '../../shared/format.ts';
import { listText } from '../../shared/intl.ts';
import { ShowcaseStatusBadge } from '../showcases/showcase-labels.tsx';
import { summaryOf } from './module-summary.ts';
import {
  detailRef,
  pageApiPath,
  publishPath,
  schedulePath,
  scheduleWithShowcasesPath,
  type PageDetail,
} from './page-types.ts';
import { PriceWarning } from './price-warning.tsx';
import { publishChangesOf, type ModuleChange, type SectionChange } from './publish-changes.ts';
import { usePublishShowcases, type PublishShowcaseRow } from './publish-showcases.ts';
import { sliderIdOf, useSliderInfo, type SliderRowInfo } from './slider-info.ts';
import {
  STALE_CODES,
  usePageCommand,
  useProblemText,
  type PageProblem,
} from './use-page-command.ts';

/** The page and its ticked draft showcases in one unit (both publish keys; storefront 1.2). */
export const publishWithShowcasesPath = (page: string): string =>
  `${pageApiPath(page)}/publish-with-showcases`;

/** What the signed-in admin may do with the showcases of the page. */
export interface ShowcaseAccess {
  readonly read: boolean;
  readonly publish: boolean;
  /** May read the slider library: the dialog names the page's sliders and says which stay hidden. */
  readonly sliders?: boolean;
}

/** Now, or at a set time with an optional return (page editor PR 4.1, design v5 section 8). */
type When = 'now' | 'later';

/**
 * Publish (page editor design v5, section 7, sample 10): what changes for buyers, module by
 * module, and the showcases of the page. A draft showcase is ticked to go live with the page
 * (john's Q2); without the showcase publish key the page is published alone and a note says so.
 * One refused showcase stops the whole publish, and the message names it. "When" (PR 4.1): now,
 * or at a set time in the Market's zone, optionally going back to the current version later. A
 * legal page is published now only. While a schedule waits, publishing now asks whether it stays.
 */
export function PublishDialog({
  page,
  csrfToken,
  showcases: access,
  zone,
  onClose,
}: {
  readonly page: PageDetail;
  readonly csrfToken: string;
  readonly showcases: ShowcaseAccess;
  readonly zone: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.pages.actions');
  const locale = useLocale();
  const p = useTranslations('content.pages.publish');
  const router = useRouter();
  const problemText = useProblemText();
  const slots = useTranslations('content.pages.editor.slot');
  const names = useTranslations('content.pages.editor.module');
  const fields = useTranslations('content.pages.editor.field');
  const command = usePageCommand(csrfToken);
  const rows = usePublishShowcases(page, true, access.read);
  const sliders = useSliderInfo(page, access.sliders === true);
  const hiddenSliders = [...sliders.values()].filter((slider) => slider.reason !== null);
  // Every draft that can go live starts ticked; the admin clears the ones that should wait.
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
  const ticked = new Set(
    access.publish
      ? (rows ?? [])
          .filter((row) => row.kind === 'publishable' && !cleared.has(row.id))
          .map((row) => row.id)
      : [],
  );
  const hasShowcases = showcaseCount(page) > 0;
  const chosen = (rows ?? []).filter((row) => row.kind === 'publishable' && ticked.has(row.id));
  const schedulable = page.legal !== true;
  const [when, setWhen] = useState<When>('now');
  const [publishAt, setPublishAt] = useState('');
  const [withReturn, setWithReturn] = useState(false);
  const [revertAt, setRevertAt] = useState('');
  const [tried, setTried] = useState(false);
  // A waiting schedule: publishing now keeps it or cancels it, as the admin chooses.
  const waiting = page.schedule?.state === 'scheduled' ? page.schedule : null;
  const [keep, setKeep] = useState<'' | 'keep' | 'cancel'>('');
  const later = when === 'later';
  const missingTime = later && (publishAt === '' || (withReturn && revertAt === ''));
  const missingChoice = !later && waiting !== null && keep === '';

  async function publish() {
    setTried(true);
    if (missingTime || missingChoice) return;
    const reviewed = { versionNo: page.draft.versionNo, updatedAt: page.draft.updatedAt };
    const ref = detailRef(page);
    const ticks = chosen.map((row) => ({
      id: row.id,
      versionId: row.draft!.versionId,
      updatedAt: row.draft!.updatedAt,
    }));
    if (later) {
      const body = { ...reviewed, publishAt, revertAt: withReturn ? revertAt : null };
      const result =
        chosen.length === 0
          ? await command.run('POST', schedulePath(ref), body)
          : await command.run('POST', scheduleWithShowcasesPath(ref), {
              ...body,
              showcases: ticks,
            });
      if (result === null || !result.ok) return;
      toast.success(p('scheduled', { count: chosen.length }));
    } else {
      const body = waiting === null ? reviewed : { ...reviewed, schedule: keep };
      const result =
        chosen.length === 0
          ? await command.run('POST', publishPath(ref), body)
          : await command.run('POST', publishWithShowcasesPath(ref), { ...body, showcases: ticks });
      if (result === null || !result.ok) return;
      toast.success(
        chosen.length === 0 ? t('published') : p('published-with', { count: chosen.length }),
      );
    }
    onClose();
    // The page is read again: the tabs start from what the API now holds.
    router.refresh();
  }

  const problem = command.problem;
  const stale =
    problem !== null &&
    (STALE_CODES.has(problem.code) ||
      problem.code === 'storefront.draft-changed' ||
      problem.showcase?.code === 'storefront.showcase-draft-changed');

  return (
    <Dialog
      open
      size="form"
      title={p('title', { title: page.title })}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          {stale ? (
            <Button
              onClick={() => {
                onClose();
                router.refresh();
              }}
            >
              {t('reload')}
            </Button>
          ) : (
            <Button
              loading={command.pending}
              disabled={hasShowcases && access.read && rows === null}
              onClick={() => void publish()}
            >
              {later
                ? p('schedule-confirm', { count: chosen.length })
                : chosen.length === 0
                  ? t('publish-confirm')
                  : p('confirm-with', { count: chosen.length })}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {problem === null ? null : (
          <Banner tone="critical">
            {publishProblemText(
              problem,
              problemText,
              t,
              p,
              (slot) => (slots.has(slot) ? slots(slot) : slot),
              locale,
            )}
          </Banner>
        )}
        <PriceWarning
          fields={page.priceFields}
          placeOf={(field) =>
            p('module-named', {
              module: names.has(field.module) ? names(field.module) : field.module,
              name: fields.has(field.path) ? fields(field.path) : field.path,
            })
          }
        />
        <ChangesSection page={page} rows={rows} sliders={sliders} />
        {hiddenSliders.map((slider, index) => (
          <Banner key={index} tone="info">
            {p('slider-hidden', {
              name: slider.name ?? p('slider-unknown'),
              reason: slider.reason ?? 'empty',
            })}
          </Banner>
        ))}
        {hasShowcases ? (
          <ShowcasesSection
            rows={rows}
            access={access}
            ticked={ticked}
            zone={zone}
            onTick={(id, on) =>
              setCleared((before) => {
                const next = new Set(before);
                if (on) next.delete(id);
                else next.add(id);
                return next;
              })
            }
          />
        ) : null}
        {schedulable ? (
          <WhenSection
            page={page}
            zone={zone}
            when={when}
            publishAt={publishAt}
            withReturn={withReturn}
            revertAt={revertAt}
            showMissing={tried}
            problem={problem}
            onWhen={setWhen}
            onPublishAt={setPublishAt}
            onWithReturn={setWithReturn}
            onRevertAt={setRevertAt}
          />
        ) : null}
        {!later && waiting !== null ? (
          <RadioGroup
            legend={p('waiting-legend')}
            name="waiting-schedule"
            value={keep}
            note={tried && keep === '' ? p('waiting-required') : undefined}
            options={[
              { value: 'keep', label: p('waiting-keep'), help: p('waiting-keep-help') },
              { value: 'cancel', label: p('waiting-cancel') },
            ]}
            onChange={(value) => setKeep(value as 'keep' | 'cancel')}
          />
        ) : null}
        <div className="flex flex-col gap-1 text-sm text-fg-muted">
          <p>
            {later
              ? p('schedule-body', { path: page.path })
              : t('publish-body', { path: page.path })}
          </p>
          <p>{t('publish-keeps')}</p>
          {page.legal === true ? <p>{t('legal-note')}</p> : null}
          {page.legal === true ? <p>{p('legal-not-scheduled')}</p> : null}
        </div>
      </div>
    </Dialog>
  );
}

/** The field codes of a refused schedule, as the API names them. */
const TIME_CODES = new Set([
  'format',
  'required',
  'not-a-local-time',
  'too-soon',
  'too-far',
  'before-publish',
  'nothing-to-return-to',
]);

/**
 * "When": now, or at a set time in the Market's zone. The frozen draft is what goes live; a later
 * change of the draft is not part of it. The return puts the version buyers see now back up.
 */
function WhenSection({
  page,
  zone,
  when,
  publishAt,
  withReturn,
  revertAt,
  showMissing,
  problem,
  onWhen,
  onPublishAt,
  onWithReturn,
  onRevertAt,
}: {
  readonly page: PageDetail;
  readonly zone: string;
  readonly when: When;
  readonly publishAt: string;
  readonly withReturn: boolean;
  readonly revertAt: string;
  readonly showMissing: boolean;
  readonly problem: PageProblem | null;
  readonly onWhen: (when: When) => void;
  readonly onPublishAt: (value: string) => void;
  readonly onWithReturn: (on: boolean) => void;
  readonly onRevertAt: (value: string) => void;
}) {
  const p = useTranslations('content.pages.publish');
  const hasSchedule = page.schedule != null;
  const fieldError = (path: string, value: string, needed: boolean): string | undefined => {
    if (showMissing && needed && value === '') return p('time-required');
    const code = problem?.fields.find((field) => field.path === path)?.code;
    return code !== undefined && TIME_CODES.has(code) ? p(`time-${code}`) : undefined;
  };
  return (
    <section className="flex flex-col gap-3">
      <RadioGroup
        legend={p('when')}
        name="publish-when"
        value={when}
        options={[
          { value: 'now', label: p('when-now') },
          {
            value: 'later',
            label: p('when-later'),
            disabled: hasSchedule,
            ...(hasSchedule ? { help: p('when-later-taken') } : {}),
          },
        ]}
        onChange={(value) => onWhen(value as When)}
      />
      {when === 'later' ? (
        <div className="flex flex-col gap-3 ps-6">
          <TextField
            label={p('publish-at')}
            help={p('publish-at-help', { zone })}
            type="datetime-local"
            value={publishAt}
            error={fieldError('publishAt', publishAt, true)}
            onChange={(event) => onPublishAt(event.target.value)}
          />
          <CheckboxRow
            label={p('return')}
            help={page.published === null ? p('return-none') : p('return-help')}
            checked={withReturn}
            disabled={page.published === null}
            onChange={(event) => onWithReturn(event.target.checked)}
          />
          {withReturn ? (
            <TextField
              label={p('return-at')}
              type="datetime-local"
              value={revertAt}
              error={fieldError('revertAt', revertAt, true)}
              onChange={(event) => onRevertAt(event.target.value)}
            />
          ) : null}
          <p className="m-0 text-sm text-fg-muted">{p('frozen-note')}</p>
        </div>
      ) : null}
    </section>
  );
}

const showcaseCount = (page: PageDetail): number =>
  Object.values(page.draft.placements)
    .flat()
    .filter((placement) => placement.module === 'showcase').length;

/** "What changes for buyers": one line per added, removed, moved, changed or hidden module. */
function ChangesSection({
  page,
  rows,
  sliders,
}: {
  readonly page: PageDetail;
  readonly rows: readonly PublishShowcaseRow[] | null;
  readonly sliders: ReadonlyMap<string, SliderRowInfo>;
}) {
  const locale = useLocale();
  const p = useTranslations('content.pages.publish');
  const editor = useTranslations('content.pages.editor');
  const names = useTranslations('content.pages.editor.module');
  const slots = useTranslations('content.pages.editor.slot');
  const fields = useTranslations('content.pages.editor.field');
  const changes = useMemo(() => publishChangesOf(page), [page]);
  const say = (key: string, values?: Record<string, string | number>): string =>
    editor.has(key) ? editor(key, values) : key.replace(/^source-name-/u, '');
  const libraryName = (change: ModuleChange): string | null => {
    const sliderId = sliderIdOf(change.placement);
    if (sliderId !== null) return sliders.get(sliderId)?.name ?? null;
    const id = change.placement.config.showcaseId;
    if (change.placement.module !== 'showcase' || typeof id !== 'string') return null;
    return rows?.find((row) => row.id === id)?.name ?? null;
  };
  const describe = (change: ModuleChange): string => {
    const module = names.has(change.placement.module)
      ? names(change.placement.module)
      : change.placement.module;
    const summary = libraryName(change) ?? summaryOf(change.placement, say);
    const what = summary === '' ? module : p('module-named', { module, name: summary });
    const where = slots.has(change.slot) ? slots(change.slot) : change.slot;
    if (change.kind === 'changed') {
      const list = (change.fields ?? []).map((key) => (fields.has(key) ? fields(key) : key));
      return p('line-changed', { what, where, fields: listText(list, locale) });
    }
    if (change.kind === 'moved') {
      return p('line-moved', { what, where, position: change.position ?? 1 });
    }
    return p(`line-${change.kind}`, { what, where });
  };
  const layout = useTranslations('content.pages.editor.layout');
  const describeSection = (change: SectionChange): string => {
    const title = change.section.title?.trim() ?? '';
    const what =
      title === ''
        ? p('section-numbered', { number: change.position })
        : p('section-named', { title });
    const where = slots.has(change.slot) ? slots(change.slot) : change.slot;
    if (change.kind === 'changed') {
      const list = (change.fields ?? []).map((key) =>
        key === 'preset'
          ? p('section-field-preset', { preset: layout(`preset.${change.section.preset}`) })
          : p(`section-field-${key}`),
      );
      return p('line-section-changed', { what, where, fields: listText(list, locale) });
    }
    if (change.kind === 'moved') {
      return p('line-moved', { what, where, position: change.position });
    }
    if (change.kind === 'added') {
      return p('line-section-added', {
        what,
        where,
        preset: layout(`preset.${change.section.preset}`),
      });
    }
    return p(`line-${change.kind}`, { what, where });
  };
  const nothing =
    changes.modules.length === 0 && changes.sections.length === 0 && changes.settings.length === 0;
  return (
    <section aria-labelledby="publish-changes" className="flex flex-col gap-2">
      <h3 id="publish-changes" className="text-sm font-semibold text-fg">
        {p('changes')}
      </h3>
      {changes.firstPublish ? <p className="text-sm text-fg">{p('first-publish')}</p> : null}
      {nothing ? (
        <p className="text-sm text-fg-muted">{p('no-module-changes')}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {changes.modules.map((change) => (
            <li
              key={`${change.kind}:${change.slot}:${change.placement.id}`}
              className="flex items-baseline gap-2 text-sm text-fg"
            >
              <span className="w-20 shrink-0 font-medium text-fg-muted">
                {p(`kind-${change.kind}`)}
              </span>
              <span className="min-w-0 break-words">{describe(change)}</span>
            </li>
          ))}
          {changes.sections.map((change) => (
            <li
              key={`section:${change.kind}:${change.slot}:${change.section.id}`}
              className="flex items-baseline gap-2 text-sm text-fg"
            >
              <span className="w-20 shrink-0 font-medium text-fg-muted">
                {p(`kind-${change.kind}`)}
              </span>
              <span className="min-w-0 break-words">{describeSection(change)}</span>
            </li>
          ))}
          {changes.settings.length === 0 ? null : (
            <li className="flex items-baseline gap-2 text-sm text-fg">
              <span className="w-20 shrink-0 font-medium text-fg-muted">{p('kind-changed')}</span>
              <span className="min-w-0 break-words">
                {p('line-settings', {
                  fields: listText(
                    changes.settings.map((key) => p(`setting-${key}`)),
                    locale,
                  ),
                })}
              </span>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

/** "Showcases on this page": a ticked checkbox for each draft that can go live with the page. */
function ShowcasesSection({
  rows,
  access,
  ticked,
  zone,
  onTick,
}: {
  readonly rows: readonly PublishShowcaseRow[] | null;
  readonly access: ShowcaseAccess;
  readonly ticked: ReadonlySet<string>;
  readonly zone: string;
  readonly onTick: (id: string, on: boolean) => void;
}) {
  const p = useTranslations('content.pages.publish');
  const locale = useLocale();
  return (
    <section aria-labelledby="publish-showcases" className="flex flex-col gap-2">
      <h3 id="publish-showcases" className="text-sm font-semibold text-fg">
        {p('showcases')}
      </h3>
      {!access.read ? (
        <p className="text-sm text-fg-muted">{p('showcases-no-read')}</p>
      ) : rows === null ? (
        <p className="flex items-center gap-2 text-sm text-fg-muted">
          <Spinner className="size-4" /> {p('showcases-loading')}
        </p>
      ) : (
        <>
          {access.publish ? null : <Banner tone="info">{p('showcases-no-publish')}</Banner>}
          <ul className="flex flex-col gap-3">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-col gap-1 rounded-md border border-line p-3">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                  <span className="break-words">
                    <bdi>{row.name ?? p('showcase-unknown')}</bdi>
                  </span>
                  {row.status === null ? null : <ShowcaseStatusBadge status={row.status} />}
                </p>
                {row.kind === 'publishable' && row.status !== 'draft' ? (
                  <p className="text-sm text-fg-muted">{p('live-changes')}</p>
                ) : null}
                {row.kind === 'publishable' && access.publish ? (
                  <CheckboxRow
                    label={p('publish-together')}
                    checked={ticked.has(row.id)}
                    onChange={(event) => onTick(row.id, event.target.checked)}
                  />
                ) : (
                  <p className="text-sm text-fg-muted">
                    {row.kind === 'ended' && row.endsAt !== null
                      ? p('row-ended-on', { date: shortDateInZone(row.endsAt, locale, zone) })
                      : p(`row-${row.kind}`)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const SHOWCASE_REASONS = new Set([
  'storefront.showcase-draft-changed',
  'storefront.showcase-checks-failed',
  'storefront.showcase-ended',
  'storefront.showcase-no-draft',
  'storefront.showcase-not-found',
  'storefront.showcase-archived',
]);

const PLAN_PROBLEMS = new Set([
  'needs-program',
  'needs-buyer-program',
  'programs-unavailable',
  'too-many-programs',
]);

function publishProblemText(
  problem: PageProblem,
  fallback: (problem: PageProblem) => string,
  t: (key: string) => string,
  p: (key: string, values?: Record<string, string>) => string,
  slotName: (slot: string) => string,
  locale: string,
): string {
  if (problem.code === 'storefront.page-showcase-refused' && problem.showcase !== undefined) {
    const reason = SHOWCASE_REASONS.has(problem.showcase.code)
      ? problem.showcase.code.replace('storefront.showcase-', '')
      : 'other';
    return p('error-showcase', {
      name: problem.showcase.name ?? p('showcase-unknown'),
      reason: p(`reason-${reason}`),
    });
  }
  if (problem.code === 'storefront.nothing-to-publish') return t('error-nothing');
  if (problem.code === 'storefront.draft-changed') return t('error-changed');
  if (problem.code === 'storefront.page-own-draft') return t('error-own-draft');
  if (problem.code === 'storefront.page-already-scheduled') return p('error-already-scheduled');
  if (problem.code === 'storefront.page-scheduled') return p('waiting-required');
  if (problem.code === 'storefront.page-legal-not-scheduled') return p('legal-not-scheduled');
  if (
    problem.fields.some(
      (field) => TIME_CODES.has(field.code) && /^(publishAt|revertAt)$/u.test(field.path),
    )
  ) {
    return p('error-time');
  }
  if (problem.status === 403) return t('error-denied');
  if (problem.fields.some((field) => field.code === 'too-few-modules')) return t('error-too-few');
  // `layout.main[2]`: the third section of Main holds no module.
  const empty = problem.fields.flatMap((field) => {
    const at = /^layout\.([a-z0-9-]+)\[(\d+)\]$/u.exec(field.path);
    return field.code === 'section-empty' && at !== null
      ? [p('empty-section', { number: String(Number(at[2]) + 1), where: slotName(at[1]!) })]
      : [];
  });
  if (empty.length > 0) return p('error-empty-sections', { sections: listText(empty, locale) });
  if (problem.fields.some((field) => field.code === 'placeholder')) return t('error-placeholder');
  // A plan module without its program, or naming one that is gone (membership PR 1.4).
  const plans = problem.fields.find((field) => PLAN_PROBLEMS.has(field.code))?.code;
  if (plans !== undefined) return p(`error-${plans}`);
  if (problem.fields.some((field) => /\.(?:programId|planIds)$/u.test(field.path))) {
    return p('error-plan-gone');
  }
  return fallback(problem);
}
