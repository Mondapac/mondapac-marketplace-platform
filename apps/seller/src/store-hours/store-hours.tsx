'use client';

import {
  Banner,
  SaveBar,
  SettingsPage,
  SettingsSection,
  SettingsViewOnlyBanner,
  toast,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { resolveZone, zoneName } from '../price/zone-time.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import type { StoreClosing, StoreStatusView } from './closing/types.ts';
import { CLOSED_FOR_DAYS_ID, CloseForDays } from './closing/close-for-days.tsx';
import {
  addDays,
  hoursOn,
  neighbourProblem,
  sameDay,
  sameHours,
  serverProblems,
  tidyGroups,
  toBody,
  toDraft,
  weekDraftOf,
  weekInForce,
  weekProblems,
  type HoursDraft,
  type ServerProblem,
  type SpecialGroup,
} from './hours.ts';
import { refreshStoreStatus, useSharedStoreStatus } from '../store-status/use-store-status.ts';
import { SpecialDays } from './special-days.tsx';
import { STORE_HOURS_PATH, storeHoursOf, type StoreHoursView } from './types.ts';
import { WeeklyHours } from './weekly-hours.tsx';
import { useHoursWords, type HoursWords } from './wording.ts';

const PREVIEW_DAYS = 7;
/** Refusals of a field the page has its own words for; the others read as "check this". */
const KNOWN = ['no-open-day', 'too-little-open-time', 'closed-too-long', 'claim-term'] as const;

const reload = async (): Promise<StoreHoursView | null> => {
  const fresh = await callApi<unknown>('GET', STORE_HOURS_PATH);
  return fresh.ok ? storeHoursOf(fresh.body) : null;
};

function problemOf(failure: ApiFailure): string {
  if (failure.code === 'access.denied' || failure.code === 'access.acting-as-refused') {
    return 'denied';
  }
  if (failure.code === 'store-hours.switched-off') return 'switched-off';
  if (failure.code === 'request.csrf') return 'csrf';
  if (failure.status === 429) return 'throttled';
  return failure.code === 'validation.failed' ? 'invalid' : 'unavailable';
}

/**
 * Settings › Store › Opening hours (seller panel upgrade PR 1.4; ADR-0064): the store's week or the
 * Market's, and the days that differ from it, saved whole with the save bar. Every time is on the
 * store's own clock. The page is not there while the Market's switch is off (R18).
 */
export function StoreHours({
  initial,
  today,
  csrfToken,
  canEdit,
  status,
  canClose,
  beforeApproval = false,
}: {
  readonly initial: StoreHoursView;
  /** Today on the store's own clock. */
  readonly today: string;
  readonly csrfToken: string;
  readonly canEdit: boolean;
  /** What the store is doing now; null when it could not be read. */
  readonly status: StoreStatusView | null;
  readonly canClose: boolean;
  /** The seller waits for its approval: nothing to close yet, and no buyer sees the hours. */
  readonly beforeApproval?: boolean;
}) {
  const t = useTranslations();
  const p = useTranslations('store-hours');
  const locale = useLocale();
  const words = useHoursWords();
  const chrome = useSettingsChrome();
  const [closing, setClosing] = useState(status?.closedDays ?? null);
  // The status in the top bar can close or open the store too: both always say the same.
  const inBar = useSharedStoreStatus();
  useEffect(() => {
    if (inBar !== null) setClosing(inBar.closedDays);
  }, [inBar]);
  const [problem, setProblem] = useState<string | null>(null);
  /** What the API refused, for the draft it was about: the next change takes it away. */
  const [refused, setRefused] = useState<{
    readonly draft: HoursDraft;
    readonly list: readonly ServerProblem[];
  } | null>(null);

  const form = useSettingsForm<StoreHoursView, HoursDraft>({
    initial,
    toDraft,
    versionOf: (view) => view.version,
    reload,
    changes: (view, draft) => changesOf(toDraft(view), draft, words, p),
  });
  const { draft, saved: view } = form;
  const savedDraft = toDraft(view);
  const { limits } = view;
  const marketWeek = weekDraftOf(view.marketWeek);
  const week = weekInForce(draft, view);
  const count = canEdit ? form.count : 0;

  const server = refused?.draft === draft ? refused.list : [];
  const serverText = (code: string) =>
    (KNOWN as readonly string[]).includes(code)
      ? p(`error.${code}`, { max: limits.closedDaysMax })
      : p('error.check');
  const listed = (at: ServerProblem['at']) => {
    const found = server.find((one) => one.at === at);
    return found === undefined ? undefined : serverText(found.code);
  };

  const dayErrors = new Map<number, string>();
  const groupErrors = new Map<string, string>();
  for (const { at, code } of server) {
    if (typeof at === 'string') continue;
    if ('day' in at) dayErrors.set(at.day, serverText(code));
    else groupErrors.set(at.first, serverText(code));
  }
  if (draft.own) {
    weekProblems(draft.week).forEach((one, day) => dayErrors.set(day, words.problem(one)));
  }
  for (const group of draft.special) {
    const clash = neighbourProblem(group, week, draft.special);
    if (clash !== null) {
      groupErrors.set(
        group.first,
        p(`error.neighbour-${clash.side}`, { at: words.clock(clash.at) }),
      );
    }
  }
  const noOpenDay = draft.own && draft.week.every(({ open }) => !open);
  const weekError = noOpenDay
    ? beforeApproval
      ? p('error.no-open-day-before-approval')
      : p.rich('error.no-open-day', {
          link: (text) => (
            <a href={`#${CLOSED_FOR_DAYS_ID}`} className="font-medium text-link underline">
              {text}
            </a>
          ),
        })
    : listed('week');
  const listError = listed('special');
  const errorCount =
    dayErrors.size +
    groupErrors.size +
    (weekError === undefined ? 0 : 1) +
    (listError === undefined ? 0 : 1);

  const change = (next: Partial<HoursDraft>) => {
    setProblem(null);
    form.setDraft((current) => ({ ...current, ...next }));
  };

  async function save() {
    if (errorCount > 0) return;
    setProblem(null);
    const sent = form.draft;
    const body = toBody(sent);
    const result = await form.run(async (expectedVersion): Promise<SaveResult<StoreHoursView>> => {
      const answer = await callApi<unknown>(
        'PUT',
        STORE_HOURS_PATH,
        { expectedVersion, ...body },
        csrfToken,
      );
      if (answer.ok) {
        const saved = storeHoursOf(answer.body);
        if (saved !== null) return { status: 'saved', saved };
        setProblem('unavailable');
        return { status: 'failed' };
      }
      const { failure } = answer;
      if (failure.status === 401) window.location.assign('/session-ended');
      else if (failure.code === 'conflict.stale') return { status: 'conflict' };
      else {
        setProblem(problemOf(failure));
        setRefused({
          draft: sent,
          list: serverProblems(failure.details?.fields ?? [], body, sent.special),
        });
      }
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      toast.success(p('saved'));
      void refreshStoreStatus();
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('stale');
  }

  const banners = [
    beforeApproval ? (
      <Banner key="before-approval" tone="info">
        {t('settings.before-approval')}
      </Banner>
    ) : null,
    canEdit ? null : (
      <SettingsViewOnlyBanner key="view-only" title={t('settings.view-only.title')}>
        {p('view-only')}
      </SettingsViewOnlyBanner>
    ),
    form.theirs === null ? null : (
      <SettingsConflictView
        key="conflict"
        conflictId={form.conflictId}
        changes={form.changes}
        winner={null}
      />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {p(`failed.${problem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);

  return (
    <SettingsPage
      title={p('title')}
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canEdit ? () => void save() : undefined}
      dirty={canEdit && form.dirty}
      dirtyCount={count}
      leave={chrome.leave}
      saveBar={
        canEdit ? (
          <SaveBar
            {...chrome.saveBar({
              count,
              errorCount,
              saving: form.saving,
              onDiscard: () => {
                form.discard();
                setProblem(null);
              },
            })}
          />
        ) : null
      }
    >
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <WeeklyHours
            draft={draft}
            saved={savedDraft}
            marketWeek={marketWeek}
            zoneName={zoneName(new Date(`${today}T12:00:00Z`), locale, resolveZone(view.zone))}
            periodsMax={limits.periodsPerDayMax}
            canEdit={canEdit}
            dayErrors={dayErrors}
            weekError={weekError}
            onChange={change}
          />
          {beforeApproval ? null : (
            <CloseForDays
              closing={closing}
              readable={status !== null}
              today={today}
              zone={resolveZone(view.zone)}
              limits={limits}
              canClose={canClose}
              csrfToken={csrfToken}
              onChange={(next) => {
                setClosing(next);
                void refreshStoreStatus();
              }}
            />
          )}
          <SpecialDays
            groups={draft.special}
            view={view}
            today={today}
            canEdit={canEdit}
            errors={groupErrors}
            listError={listError}
            onChange={(special) => change({ special })}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <NextDays
            changed={count > 0}
            week={week}
            special={draft.special}
            closing={closing}
            today={today}
          />
          <SettingsSection title={p('effects.title')}>
            <ul className="flex list-disc flex-col gap-2 py-4 pe-5 ps-9 text-sm text-fg-secondary">
              {(['buyers', 'instant', 'windows', 'accept'] as const).map((key) => (
                <li key={key}>{p(`effects.${key}`)}</li>
              ))}
            </ul>
          </SettingsSection>
        </div>
      </div>
    </SettingsPage>
  );
}

/** The next seven days as the draft would have them, special days marked by their name. */
function NextDays({
  changed,
  week,
  special,
  closing,
  today,
}: {
  /** The page holds changes that are not saved yet. */
  readonly changed: boolean;
  readonly week: HoursDraft['week'];
  readonly special: readonly SpecialGroup[];
  readonly closing: StoreClosing | null;
  readonly today: string;
}) {
  const p = useTranslations('store-hours');
  const words = useHoursWords();
  return (
    <SettingsSection
      title={p('preview.title')}
      description={changed ? p('preview.help') : undefined}
    >
      <ul aria-label={p('preview.title')}>
        {Array.from({ length: PREVIEW_DAYS }, (_, i) => addDays(today, i)).map((date) => {
          const away = closing !== null && closing.firstDate <= date && date <= closing.lastDate;
          const { periods, label } = away
            ? { periods: [], label: p('closing.title') }
            : hoursOn(date, week, special);
          return (
            <li key={date} className="border-b border-line-row px-5 py-2.5 text-sm last:border-b-0">
              <span className="font-medium text-fg">
                {date === today ? p('preview.today') : words.date(date)}
              </span>
              <span className="block text-fg-secondary tabular-nums">{words.periods(periods)}</span>
              {label === '' ? null : (
                <span className="block break-words text-fg-muted">{label}</span>
              )}
            </li>
          );
        })}
      </ul>
    </SettingsSection>
  );
}

/** Each weekday and each row of special days that differs is one change. */
function changesOf(
  saved: HoursDraft,
  draft: HoursDraft,
  words: HoursWords,
  p: ReturnType<typeof useTranslations<'store-hours'>>,
): readonly FieldChange[] {
  const changes: FieldChange[] = [];
  if (saved.own !== draft.own) {
    const onOff = (own: boolean) => p(own ? 'on' : 'off');
    changes.push({
      key: 'own',
      label: p('own.label'),
      saved: onOff(saved.own),
      yours: onOff(draft.own),
    });
  }
  if (draft.own) {
    for (const { day, name } of words.weekdays) {
      const [before, after] = [saved.week[day - 1]!, draft.week[day - 1]!];
      if (sameDay(before, after)) continue;
      changes.push({
        key: `day-${day}`,
        label: name,
        saved: words.day(before),
        yours: words.day(after),
      });
    }
  }
  const [before, after] = [tidyGroups(saved.special), tidyGroups(draft.special)];
  const text = (group: SpecialGroup | undefined) =>
    group === undefined
      ? p('special.none')
      : [words.range(group), group.label, words.periods(group.periods)].filter(Boolean).join(' · ');
  const firsts = [...new Set([...before, ...after].map(({ first }) => first))].sort();
  for (const first of firsts) {
    const [was, now] = [before, after].map((all) => all.find((one) => one.first === first));
    const same =
      was !== undefined &&
      now !== undefined &&
      was.last === now.last &&
      was.label === now.label &&
      sameHours(was.periods, now.periods);
    if (same) continue;
    changes.push({
      key: `special-${first}`,
      label: p('special.change', { date: words.date(first) }),
      saved: text(was),
      yours: text(now),
    });
  }
  return changes;
}
