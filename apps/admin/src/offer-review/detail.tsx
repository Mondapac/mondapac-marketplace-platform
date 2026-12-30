'use client';

import { localizedEntry } from '../shared/localized.ts';
import { Badge, Banner, Button, Select, TextAreaField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import {
  CHECKLIST_HELP_ID,
  ChecklistTicks,
  type TickGroup,
} from '../business-activities/checklist-ticks.tsx';
import { formatInstantInZone } from '../shared/format.ts';
import { CHANGE_REASONS } from '../catalog/types.ts';
import { ChangeDiff } from './diff-view.tsx';
import { decisionProblemOf, type DecisionProblem } from './decision-errors.ts';
import { SafeText } from './safe-text.tsx';
import { ReasonChips } from './reason-chips.tsx';
import { StandingSummary } from './standing-summary.tsx';
import { STANDING_VIEW_PERMISSIONS, standingOf, standingPath, type Standing } from './standing.ts';
import { NOTE_MAX, changeName, firstName, type ChangeRow, type FirstRow } from './types.ts';
import { useCertificateTypeWords, useValueWords } from '../shared/code-words.ts';

export type Subject =
  | { readonly kind: 'first'; readonly row: FirstRow }
  | { readonly kind: 'edit'; readonly row: ChangeRow };

export type Decision = 'approve' | 'request-changes' | 'reject';

export const subjectId = (subject: Subject): string =>
  subject.kind === 'first' ? subject.row.offerId : subject.row.changeId;
export const subjectName = (subject: Subject): string =>
  subject.kind === 'first' ? firstName(subject.row) : changeName(subject.row);

const noteLength = (text: string): number => [...text.trim()].length;

/** GET `catalog/admin/offers/:offerId/review-checklist` (business activities v2, phase 5). */
interface ChecklistBody {
  readonly required: boolean;
  readonly activities: readonly {
    readonly id: string;
    readonly code: string;
    readonly active: boolean;
    readonly names: readonly { readonly locale: string; readonly name: string }[];
    readonly items: readonly { readonly id: string; readonly text: string }[];
  }[];
}

/** The checklist of a seller's first Offer: none needed, being read, unreadable, or its groups. */
type OfferChecklist =
  | { readonly state: 'none' }
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'ready'; readonly groups: readonly TickGroup[] };

/** The activity's name in the panel language when it has one, else in English, else the first, else its code. */
function activityTitle(activity: ChecklistBody['activities'][number], locale: string): string {
  const names = Object.fromEntries(activity.names.map((entry) => [entry.locale, entry.name]));
  return localizedEntry(names, locale)?.text ?? activity.code;
}

/**
 * What one held Offer is and the decision on it: the product and seller, why it waits, what the
 * seller wrote (a first publication) or the Live | Proposed diff (an edit), the seller's standing,
 * and the decision bar. The drawer and the deep-link page both show this. A note of 1 to 2000
 * characters is required to request changes or reject an edit and optional on approval; a first
 * publication is sent back with one prepared reason instead. Every decision is the API's: a
 * refusal is told here, never worked around.
 */
export function ReviewDetail({
  subject,
  csrfToken,
  zone,
  canDecide,
  viewerKeys,
  onDecided,
  onReload,
  onDirtyChange,
  layout = 'drawer',
}: {
  readonly subject: Subject;
  /** `drawer` has the panel's side padding to bleed the sticky bar through; `page` has none. */
  readonly layout?: 'drawer' | 'page';
  readonly csrfToken: string;
  readonly zone: string;
  /** The admin holds `catalog.product.approve`; without it no decision button shows. */
  readonly canDecide: boolean;
  /** The admin's permission keys, for the optional standing read. */
  readonly viewerKeys: readonly string[];
  /** The decision was made; the list leaves the row and opens the next. */
  readonly onDecided: (decided: Decision) => void;
  /** The row changed meanwhile: read it again. */
  readonly onReload: () => void;
  /** Something is typed that closing would lose. */
  readonly onDirtyChange?: (dirty: boolean) => void;
}) {
  const t = useTranslations('offer-review.detail');
  const td = useTranslations('offer-review.decide');
  const tr = useTranslations('catalog.review');
  const th = useTranslations('offer-review.handling');
  const typeLabel = useCertificateTypeWords();
  const wordOf = useValueWords();
  const locale = useLocale();
  const edit = subject.kind === 'edit';
  const id = subjectId(subject);
  const busy = useRef(false);
  const [note, setNote] = useState('');
  const [reasonCode, setReasonCode] = useState('');
  // A first publication shows its prepared reasons only once the reviewer chooses to send it back.
  const [sendingBack, setSendingBack] = useState(false);
  const reasonField = useRef<HTMLSelectElement>(null);
  const sendBackButton = useRef<HTMLButtonElement>(null);
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState<Decision | null>(null);
  const [problem, setProblem] = useState<DecisionProblem | null>(null);
  const [standing, setStanding] = useState<Standing | null>(null);
  // Phase 5: the review checklist a seller's first Offer needs ticked before Approve.
  const [checklist, setChecklist] = useState<OfferChecklist>({ state: 'none' });
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [checklistRead, setChecklistRead] = useState(0);
  const sellerId = subject.row.sellerId;
  const canSeeStanding = STANDING_VIEW_PERMISSIONS.every((key) => viewerKeys.includes(key));

  // Focus follows the choice: into the reason field when it opens, back to the button when it closes.
  const wasSendingBack = useRef(false);
  useEffect(() => {
    if (sendingBack) reasonField.current?.focus();
    else if (wasSendingBack.current) sendBackButton.current?.focus();
    wasSendingBack.current = sendingBack;
  }, [sendingBack]);

  useEffect(() => {
    onDirtyChange?.(note !== '' || reasonCode !== '');
  }, [note, reasonCode, onDirtyChange]);

  useEffect(() => {
    setStanding(null);
    if (!canSeeStanding) return;
    let live = true;
    void callApi<unknown>('GET', standingPath(sellerId)).then((result) => {
      if (live && result.ok) setStanding(standingOf(result.body));
    });
    return () => {
      live = false;
    };
  }, [sellerId, canSeeStanding]);

  const readChecklist = canDecide && subject.kind === 'first';
  useEffect(() => {
    setTicked(new Set());
    setMissing(new Set());
    if (!readChecklist) {
      setChecklist({ state: 'none' });
      return;
    }
    let live = true;
    setChecklist({ state: 'loading' });
    void callApi<ChecklistBody>(
      'GET',
      `catalog/admin/offers/${encodeURIComponent(id)}/review-checklist`,
    ).then((result) => {
      if (!live) return;
      if (!result.ok) {
        if (result.failure.status === 401) window.location.assign('/session-ended');
        else setChecklist({ state: 'failed' });
        return;
      }
      // The API answers `required` false for any Offer but a seller's first: nothing to tick.
      const body = result.body as Partial<ChecklistBody>;
      if (body.required !== true || body.activities === undefined) {
        setChecklist({ state: 'none' });
        return;
      }
      // The API lists the seller's main activity first: mark it by its place in the whole list,
      // before activities without items are left out, so an extra never takes the Main badge.
      const groups = body.activities
        .map((activity, index) => ({
          key: activity.id,
          title: activityTitle(activity, locale),
          main: index === 0,
          active: activity.active,
          items: activity.items,
        }))
        .filter((group) => group.items.length > 0);
      setChecklist(groups.length > 0 ? { state: 'ready', groups } : { state: 'none' });
    });
    return () => {
      live = false;
    };
  }, [readChecklist, id, locale, checklistRead]);
  const checklistItems =
    checklist.state === 'ready' ? checklist.groups.flatMap((group) => group.items) : [];
  const checklistDone =
    checklist.state === 'none' ||
    (checklist.state === 'ready' && checklistItems.every((item) => ticked.has(item.id)));

  const row = subject.row;
  const status = edit ? (row as ChangeRow).status : 'pending';
  const decided = status !== 'pending';
  const allowed = (action: Decision) => canDecide && !decided && row.actions.includes(action);
  const trimmed = note.trim();
  const noteOk = noteLength(note) >= 1 && noteLength(note) <= NOTE_MAX;
  const noteTooLong = noteLength(note) > NOTE_MAX;
  const sellerFirst = subject.kind === 'first';
  const ready = (action: Decision): boolean =>
    pending === null &&
    (action === 'approve'
      ? !noteTooLong && checklistDone
      : sellerFirst
        ? reasonCode !== ''
        : noteOk);

  async function decide(action: Decision) {
    if (busy.current || !ready(action)) return;
    busy.current = true;
    setPending(action);
    setProblem(null);
    const result = edit
      ? await callApi<unknown>(
          'POST',
          `catalog/admin/offer-changes/${id}/${action}`,
          // Approve takes an optional note; the other two a required one.
          action === 'approve' && trimmed === '' ? {} : { note: trimmed },
          csrfToken,
        )
      : await callApi<unknown>(
          'POST',
          `catalog/admin/offers/${id}/${action}`,
          action === 'approve'
            ? {
                version: (row as FirstRow).version,
                ...(checklistItems.length === 0
                  ? {}
                  : { checklistItemIds: checklistItems.map((item) => item.id) }),
              }
            : { version: (row as FirstRow).version, reasonCode },
          csrfToken,
        );
    busy.current = false;
    setPending(null);
    if (result.ok) {
      toast.success(td(`done.${action}`));
      onDecided(action);
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(decisionProblemOf(result.failure));
    setTouched(true);
    if (result.failure.code === 'offer.checklist-incomplete') {
      setMissing(new Set(result.failure.details?.missing ?? []));
    } else if (result.failure.code === 'offer.checklist-changed') {
      setChecklistRead((value) => value + 1);
    }
  }

  const supersededCause = edit ? (row as ChangeRow).supersededCause : null;
  const noteRequiredError =
    touched && !sellerFirst && edit && !noteOk && trimmed === ''
      ? td('note-required')
      : noteTooLong
        ? td('note-too-long', { max: NOTE_MAX })
        : undefined;

  const submitted =
    row.submittedAt === null ? null : formatInstantInZone(row.submittedAt, locale, zone);
  const first = subject.kind === 'first' ? subject.row : null;
  const change = subject.kind === 'edit' ? subject.row : null;
  const description =
    first === null ? [] : Object.entries(first.description).filter(([, v]) => v !== '');
  return (
    <div className="flex min-h-full flex-col gap-4">
      <header className="flex flex-col gap-2">
        <h3 className="m-0 text-base font-semibold break-words">
          <bdi>{subjectName(subject)}</bdi>
        </h3>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-fg-muted">{t('seller')}</dt>
          <dd className="m-0 min-w-0 break-words">
            <a
              className="font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
              href={`/sellers/${sellerId}`}
            >
              <bdi>{row.storeName ?? t('seller-unnamed')}</bdi>
            </a>
          </dd>
          <dt className="text-fg-muted">{t('why')}</dt>
          <dd className="m-0">
            <ReasonChips reasons={first?.reasons ?? change?.reasons ?? []} />
          </dd>
          <dt className="text-fg-muted">{t('submitted')}</dt>
          <dd className="m-0">{submitted ?? '-'}</dd>
          {first !== null ? (
            <>
              <dt className="text-fg-muted">{t('version')}</dt>
              <dd className="m-0">{t('version-value', { version: first.version })}</dd>
            </>
          ) : change !== null ? (
            <>
              <dt className="text-fg-muted">{t('version')}</dt>
              <dd className="m-0">
                {change.offer === null
                  ? t('base-version', { base: change.baseOfferVersion })
                  : t('base-version-now', {
                      base: change.baseOfferVersion,
                      now: change.offer.version,
                    })}
              </dd>
            </>
          ) : null}
        </dl>
      </header>

      {decided ? (
        <Banner tone="attention">
          {status === 'superseded'
            ? td('superseded', { cause: td(`cause.${supersededCause ?? 'unknown'}`) })
            : td('decided', { status: td(`status.${status}`) })}
        </Banner>
      ) : null}

      {first !== null ? (
        <section className="flex flex-col gap-3" aria-label={t('content')}>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-fg-muted">{t('sku')}</dt>
            <dd className="m-0 break-all">
              <bdi>{first.sellerSku}</bdi>
            </dd>
            <dt className="text-fg-muted">{t('condition')}</dt>
            <dd className="m-0">{wordOf(first.conditionCode) ?? first.conditionCode}</dd>
            <dt className="text-fg-muted">{t('handling')}</dt>
            <dd className="m-0">
              {first.handling === null ? t('handling-missing') : th(first.handling)}
            </dd>
            <dt className="text-fg-muted">{t('tags')}</dt>
            <dd className="m-0">
              {first.tagTypes.length === 0 ? (
                t('no-tags')
              ) : (
                <ul className="m-0 flex list-none flex-wrap gap-1 p-0">
                  {first.tagTypes.map((code) => (
                    <li key={code}>
                      <Badge tone="info">{typeLabel(code)}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </dl>
          <div className="rounded-md bg-muted p-3">
            <h4 className="m-0 mb-1 text-sm font-medium">{t('description')}</h4>
            {description.length === 0 ? (
              <p className="m-0 text-fg-muted">{tr('field.no-description')}</p>
            ) : (
              description.map(([code, text]) => (
                <p key={code} className="m-0 break-words whitespace-pre-line">
                  <span className="me-2 text-fg-muted">
                    <bdi>{code}</bdi>
                  </span>
                  <SafeText text={text} />
                </p>
              ))
            )}
          </div>
        </section>
      ) : change !== null ? (
        <ChangeDiff change={change} />
      ) : null}

      {canSeeStanding && standing !== null ? (
        <section aria-label={t('standing')} className="rounded-md border border-line p-3">
          <h4 className="m-0 mb-2 text-sm font-medium">{t('standing')}</h4>
          <StandingSummary standing={standing} zone={zone} />
        </section>
      ) : null}

      {change?.decisionNote ? (
        <p className="m-0 text-sm">
          <span className="font-medium">{t('decision-note')}</span>{' '}
          <SafeText text={change.decisionNote} />
        </p>
      ) : null}

      {canDecide ? (
        <div
          className={`sticky ${layout === 'drawer' ? '' : 'bottom-0'} mt-auto flex flex-col gap-3 border-t border-line bg-surface py-3 ${layout === 'drawer' ? '-bottom-4 -mx-4 -mb-4 px-4 pb-4 sm:-mx-6 sm:px-6' : ''}`}
        >
          {problem === null ? null : (
            <Banner tone="critical">
              {td(`error.${problem.key}`)}
              {problem.reload ? (
                <>
                  {' '}
                  <button
                    type="button"
                    className="font-semibold underline focus-visible:outline-2 focus-visible:outline-focus"
                    onClick={onReload}
                  >
                    {td('reload')}
                  </button>
                </>
              ) : null}
            </Banner>
          )}
          {decided ? null : sellerFirst ? (
            allowed('request-changes') && sendingBack ? (
              <Select
                ref={reasonField}
                name="reasonCode"
                label={td('reason')}
                value={reasonCode}
                placeholder={tr('reason.choose')}
                disabled={pending !== null}
                options={CHANGE_REASONS.map((value) => ({ value, label: tr(`reason.${value}`) }))}
                onChange={(event) => setReasonCode(event.target.value)}
              />
            ) : null
          ) : (
            <TextAreaField
              name="note"
              label={td('note')}
              help={td('note-help')}
              rows={2}
              value={note}
              disabled={pending !== null}
              error={noteRequiredError}
              counter={td('note-counter', { count: noteLength(note), max: NOTE_MAX })}
              onChange={(event) => setNote(event.target.value)}
              onBlur={() => setTouched(true)}
            />
          )}
          {allowed('approve') && !sendingBack ? (
            checklist.state === 'loading' ? (
              <p className="m-0 text-sm text-fg-muted" role="status">
                {td('checklist.loading')}
              </p>
            ) : checklist.state === 'failed' ? (
              <Banner tone="critical">
                {td('checklist.failed')}{' '}
                <button
                  type="button"
                  className="font-semibold underline focus-visible:outline-2 focus-visible:outline-focus"
                  onClick={() => setChecklistRead((value) => value + 1)}
                >
                  {td('checklist.retry')}
                </button>
              </Banner>
            ) : checklist.state === 'ready' ? (
              <ChecklistTicks
                groups={checklist.groups}
                ticked={ticked}
                missing={missing}
                disabled={pending !== null}
                onChange={setTicked}
              />
            ) : null
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {allowed('approve') && !sendingBack ? (
              <Button
                loading={pending === 'approve'}
                disabled={!ready('approve') || (pending !== null && pending !== 'approve')}
                {...(checklist.state === 'ready' && !checklistDone
                  ? { 'aria-describedby': CHECKLIST_HELP_ID }
                  : {})}
                onClick={() => void decide('approve')}
              >
                {td('approve')}
              </Button>
            ) : null}
            {allowed('request-changes') ? (
              <Button
                ref={sendBackButton}
                variant="secondary"
                loading={pending === 'request-changes'}
                disabled={
                  sellerFirst && sendingBack
                    ? !ready('request-changes')
                    : !sellerFirst && !ready('request-changes')
                }
                onClick={() => {
                  if (sellerFirst && !sendingBack) setSendingBack(true);
                  else void decide('request-changes');
                }}
              >
                {sellerFirst && sendingBack ? td('send-back') : td('request-changes')}
              </Button>
            ) : null}
            {sellerFirst && sendingBack ? (
              <Button
                variant="link"
                disabled={pending !== null}
                onClick={() => {
                  setSendingBack(false);
                  setReasonCode('');
                }}
              >
                {td('send-back-cancel')}
              </Button>
            ) : null}
            {edit && allowed('reject') ? (
              <Button
                variant="destructive"
                loading={pending === 'reject'}
                disabled={!ready('reject') || (pending !== null && pending !== 'reject')}
                onClick={() => void decide('reject')}
              >
                {td('reject')}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="m-0 text-sm text-fg-muted">{td('view-only')}</p>
      )}
    </div>
  );
}
