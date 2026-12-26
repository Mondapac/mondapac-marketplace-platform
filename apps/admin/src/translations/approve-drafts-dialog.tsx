'use client';

import { Badge, Banner, Button, CheckboxRow, Dialog, Select, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { languageLabel } from '../shared/intl.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  AI_DRAFT_PARTS_PATH,
  AI_DRAFT_SAMPLE_PATH,
  AI_DRAFTS_APPROVE_PATH,
  placeOf,
  TRANSLATION_KINDS,
  type TranslationKind,
  type TranslationLanguage,
} from './types.ts';
import { problemOf } from './writes.ts';

interface DraftPart {
  readonly kind: TranslationKind;
  readonly area: string;
  readonly texts: number;
}

/** What one approval is about: the whole language (no kind), a place (no area) or one area. */
interface Choice {
  readonly id: string;
  readonly kind?: TranslationKind;
  readonly area?: string;
  readonly label: string;
  /** The place of an area: the areas stand under it. */
  readonly group?: string;
}

/** `doubt`: a check doubts the words. The others say what a text is about. */
const SUBJECTS = ['doubt', 'money', 'certificate', 'delete'] as const;
type Subject = (typeof SUBJECTS)[number];

interface Sample {
  /** The texts one approval takes. */
  readonly texts: number;
  readonly more: boolean;
  readonly subjects: Readonly<Record<Subject, number>>;
  /** Of the texts: a second person approves them after this. */
  readonly twoPeople: number;
  /** Of the texts: protected email texts, which take a two-step code. */
  readonly coded: number;
  /** Left out: a check refuses them. */
  readonly refused: number;
  /** Names exactly these texts; the API approves nothing when one of them changed. */
  readonly digest: string;
  readonly sample: readonly {
    readonly key: string;
    readonly english: string;
    readonly text: string;
    readonly subjects: readonly Subject[];
  }[];
}

/** Refusals that come before the first text is written. Any other failure may have come on the way. */
const NOTHING_APPROVED: readonly string[] = [
  'validation.failed',
  'access.denied',
  'request.csrf',
  'request.throttled',
  'languages.not-found',
];
const approvedNothing = ({ code }: ApiFailure): boolean =>
  NOTHING_APPROVED.includes(code) || code.startsWith('second-factor.');

const sum = (parts: readonly DraftPart[]): number =>
  parts.reduce((total, { texts }) => total + texts, 0);

/** What the person approves without reading it one by one, in numbers. */
function Included({ sample }: { readonly sample: Sample }) {
  const t = useTranslations('translations.bulk');
  const counted = SUBJECTS.filter((subject) => sample.subjects[subject] > 0);
  return (
    <>
      {counted.length === 0 ? null : (
        <Banner tone="attention">
          <p>{t('included')}</p>
          <ul className="list-disc ps-5">
            {counted.map((subject) => (
              <li key={subject}>{t(`count.${subject}`, { count: sample.subjects[subject] })}</li>
            ))}
          </ul>
          {counted.length > 1 ? <p>{t('counted-twice')}</p> : null}
        </Banner>
      )}
      {sample.twoPeople > 0 ? <p>{t('two-people', { count: sample.twoPeople })}</p> : null}
      {sample.coded > 0 ? <p>{t('coded', { count: sample.coded })}</p> : null}
      {sample.refused > 0 ? <p>{t('refused', { count: sample.refused })}</p> : null}
    </>
  );
}

/**
 * Approves AI drafts together (translation plan 2.1; owner decision of 26 Dec 2026): choose the whole
 * language, a place or one area, see how many of the texts are doubtful or sensitive, read the sample the
 * API picked, approve. A translator corrects texts later: the list has a filter for them.
 */
export function ApproveDraftsDialog({
  language,
  csrfToken,
  onClose,
  onApproved,
}: {
  readonly language: TranslationLanguage;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Texts were approved, perhaps not all of them: the list is out of date. `close` when all went well. */
  readonly onApproved: (close: boolean) => void;
}) {
  const locale = useLocale();
  const t = useTranslations('translations.bulk');
  const kinds = useTranslations('translations.list.filter.kind');
  const guardedCall = useGuardedCall();
  const errors = useTranslations('translations.error');
  const [parts, setParts] = useState<readonly DraftPart[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [sample, setSample] = useState<Sample | null>(null);
  const [read, setRead] = useState(false);
  const [pending, setPending] = useState(false);
  /** A request that failed: a key under `translations.error`. */
  const [problem, setProblem] = useState<string | null>(null);
  /** Why there is a new sample. It stays until another part is chosen or the approval is done. */
  const [notice, setNotice] = useState<'changed' | 'stopped' | null>(null);
  /** Counts the reasons shown: the same one twice takes the focus twice. */
  const [raised, setRaised] = useState(0);
  const noteId = useId();
  const cancel = useRef<HTMLButtonElement | null>(null);
  const banner = useRef<HTMLDivElement | null>(null);
  const inFlight = useRef(false);
  /** The answer of a part that is not chosen any more is dropped. */
  const asked = useRef('');

  const fail = useCallback((failure: ApiFailure) => {
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(problemOf(failure));
    setRaised((count) => count + 1);
  }, []);

  const load = useCallback(async () => {
    const result = await callApi<{ readonly parts: readonly DraftPart[] }>(
      'GET',
      `${AI_DRAFT_PARTS_PATH}?${new URLSearchParams({ language: language.code }).toString()}`,
    );
    if (result.ok) setParts(result.body.parts);
    else fail(result.failure);
  }, [language.code, fail]);
  useEffect(() => {
    void load();
  }, [load]);

  const name = languageLabel(language, locale);
  const places = TRANSLATION_KINDS.map((kind) => ({
    kind,
    areas: (parts ?? []).filter((each) => each.kind === kind && each.texts > 0),
  })).filter(({ areas }) => areas.length > 0);
  const choices: readonly Choice[] = [
    // With one place, its own line says the same.
    ...(places.length > 1
      ? [{ id: 'all', label: t('everything', { language: name, count: sum(parts ?? []) }) }]
      : []),
    ...places.flatMap(({ kind, areas }): Choice[] => [
      { id: kind, kind, label: t('one-place', { place: kinds(kind), count: sum(areas) }) },
      // The only area of a place is the place.
      ...(areas.length < 2 ? [] : areas).map(({ area, texts }) => ({
        id: `${kind}:${area}`,
        kind,
        area,
        label: t('one-area', { area: placeOf(area).area, count: texts }),
        group: kinds(kind),
      })),
    ]),
  ];
  const part = choices.find((each) => each.id === chosen);

  async function choose(next: Choice | undefined): Promise<void> {
    const id = next?.id ?? '';
    asked.current = id;
    setChosen(id);
    if (id !== chosen) setNotice(null);
    setSample(null);
    setRead(false);
    setProblem(null);
    if (next === undefined) return;
    const query = new URLSearchParams({ language: language.code });
    if (next.kind !== undefined) query.set('kind', next.kind);
    if (next.area !== undefined) query.set('area', next.area);
    const result = await callApi<Sample>('GET', `${AI_DRAFT_SAMPLE_PATH}?${query.toString()}`);
    if (asked.current !== id) return;
    if (result.ok) setSample(result.body);
    else fail(result.failure);
  }

  async function approve() {
    if (inFlight.current || part === undefined || sample === null) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    // The protected texts of the emails take a two-step code; without one nothing is approved.
    const result = await guardedCall<{
      readonly approved: number;
      readonly waiting: number;
      readonly skipped: number;
    }>(
      'POST',
      AI_DRAFTS_APPROVE_PATH,
      { language: language.code, kind: part.kind, area: part.area, digest: sample.digest },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (isStepUpCancelled(result)) return;
    if (result.ok) {
      const { approved, waiting, skipped } = result.body;
      if (approved > 0) toast.success(t('done', { count: approved }));
      if (waiting > 0) toast.info(t('waiting', { count: waiting }));
      if (skipped > 0) toast.info(t('skipped', { count: skipped }));
      onApproved(true);
      return;
    }
    const moved = result.failure.code === 'translations.conflict';
    // It approved nothing, and says what to do.
    if (approvedNothing(result.failure)) {
      fail(result.failure);
      return;
    }
    // The texts moved since the sample was read, or the approval stopped on its way and a part of them is
    // approved: the person reads a new sample before the rest.
    // After a stop, a conflict does not mean that nothing was approved: the first warning stays.
    setNotice((before) => (moved && before !== 'stopped' ? 'changed' : 'stopped'));
    setRaised((count) => count + 1);
    if (!moved) onApproved(false);
    void load();
    await choose(part);
  }

  // A new sample takes the place of the one that was read, or nothing does: the reason takes the focus.
  useEffect(() => {
    if (raised > 0) banner.current?.focus();
  }, [raised]);

  const note = pending ? 'wait' : sample !== null && sample.texts > 0 && !read ? 'tick' : null;

  return (
    <Dialog
      open
      title={t('title', { language: name })}
      onClose={pending ? () => undefined : onClose}
      initialFocus={cancel}
      {...(note === null
        ? {}
        : {
            actionsNote: (
              <span id={noteId} role="status">
                {t(note)}
              </span>
            ),
          })}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            onClick={() => void approve()}
            loading={pending}
            loadingLabel={t('approving')}
            disabled={sample === null || sample.texts === 0}
            softDisabled={!read}
            aria-describedby={note === null ? undefined : noteId}
          >
            {t('confirm', { count: sample?.texts ?? 0 })}
          </Button>
        </>
      }
    >
      <p>{t('body')}</p>
      {problem === null && notice === null ? null : (
        <div ref={banner} tabIndex={-1} className="mt-4 flex flex-col gap-3 outline-none!">
          {notice === null ? null : <Banner tone="attention">{t(notice)}</Banner>}
          {problem === null ? null : (
            <Banner tone="critical">
              {errors(problem)}{' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => {
                  // This button goes away with the reason.
                  cancel.current?.focus();
                  setProblem(null);
                  void load();
                  // A part that left the list has no sample any more; what is known about it stays.
                  if (part !== undefined) void choose(part);
                }}
              >
                {t('retry')}
              </button>
            </Banner>
          )}
        </div>
      )}
      {parts === null ? (
        problem === null ? (
          <p className="mt-4 text-sm text-fg-muted" role="status">
            {t('loading')}
          </p>
        ) : null
      ) : choices.length === 0 ? (
        <p className="mt-4">{t('nothing', { language: name })}</p>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          <Select
            label={t('area')}
            value={chosen}
            disabled={pending}
            options={[
              { value: '', label: t('choose') },
              ...choices.map(({ id, label, group }) => ({
                value: id,
                label,
                ...(group === undefined ? {} : { group }),
              })),
            ]}
            onChange={(event) => void choose(choices.find(({ id }) => id === event.target.value))}
          />
          {part === undefined || sample !== null || problem !== null ? null : (
            <p className="text-sm text-fg-muted" role="status">
              {t('counting')}
            </p>
          )}
          {sample === null ? null : sample.texts === 0 ? (
            <p role="status">{t(sample.refused > 0 ? 'only-refused' : 'none-left')}</p>
          ) : (
            <>
              {notice === null ? null : <p>{t('again')}</p>}
              <Included sample={sample} />
              <p role="status" className="font-medium text-fg">
                {t('sample', { shown: sample.sample.length, count: sample.texts })}
                {sample.more ? ` ${t('more', { count: sample.texts })}` : ''}
              </p>
              <ul
                className="flex max-h-80 flex-col divide-y divide-line overflow-auto rounded-md border border-line px-3 focus-visible:-outline-offset-2!"
                tabIndex={0}
                aria-label={t('sample-label')}
              >
                {sample.sample.map(({ key, english, text, subjects }) => (
                  <li key={key} className="py-3 wrap-anywhere">
                    <span dir="ltr" lang="en" className="block whitespace-pre-wrap text-fg-muted">
                      {english}
                    </span>
                    <span
                      dir={language.direction}
                      lang={language.code}
                      className="block whitespace-pre-wrap"
                    >
                      {text}
                    </span>
                    <code dir="ltr" className="block text-sm text-fg-muted">
                      {key}
                    </code>
                    {subjects.length === 0 ? null : (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {subjects.map((subject) => (
                          <Badge key={subject} tone={subject === 'doubt' ? 'attention' : 'neutral'}>
                            {t(`subject.${subject}`)}
                          </Badge>
                        ))}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              <p className="text-sm text-fg-muted">{t('wrong')}</p>
              <CheckboxRow
                label={t(sample.texts > sample.sample.length ? 'read-sample' : 'read', {
                  count: sample.sample.length,
                })}
                checked={read}
                disabled={pending}
                onChange={(event) => setRead(event.target.checked)}
              />
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
