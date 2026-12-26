'use client';

import { Card, FieldStatus, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FocusEvent, type FormEvent } from 'react';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import { ActivityFields, type ChosenActivities } from './activity-fields.tsx';
import { claimWordsIn, claimWordsInSlug } from './claim-words.ts';
import { sameText } from './kept.ts';
import { askedOf, type AskedPart } from './asked-changes.ts';
import { AskedField, useFocusAsked } from './asked-field.tsx';
import { ProblemBanner } from './problem-banner.tsx';
import { SLUG_MAX, SLUG_MIN, slugFormatOk, suggestSlug } from './slug.ts';
import { StepActions } from './step-actions.tsx';
import { Pair, STEP_FORM, StepBody } from './step-layout.tsx';
import { SETUP_ROOT } from './steps.ts';
import { StorePreview } from './store-preview.tsx';
import type { ActivityChoices, MyFile } from './types.ts';
import { useSlugCheck } from './use-slug-check.ts';
import { useStepSave } from './use-step-save.ts';
import { useWithdrawGuard } from './use-withdraw-guard.tsx';

const isInput = (path: string) =>
  ['storeName', 'slug', 'mainActivityId'].includes(path) || path.startsWith('extraActivityIds');
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** On the way to "Save and continue" the save itself checks the address. */
const toSubmit = (event: FocusEvent) =>
  event.relatedTarget instanceof HTMLButtonElement && event.relatedTarget.type === 'submit';

/**
 * Step 2: the store name, the store address and what the store sells. The address follows the name
 * until the seller writes one, without the Market's claim words. A name with a claim word is only
 * warned about: it is decided in the review.
 */
export function StoreForm({
  file,
  csrfToken,
  storefrontAddress,
  claimWords,
  choices,
  initialActivities,
  fix = null,
}: {
  readonly file: MyFile;
  readonly csrfToken: string;
  readonly storefrontAddress: string | null;
  readonly claimWords: readonly string[];
  readonly choices: ActivityChoices;
  readonly initialActivities: ChosenActivities;
  /** The part the seller opened from the list of what to change; it takes the focus. */
  readonly fix?: AskedPart | null;
}) {
  const t = useTranslations();
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(file.general.storeName ?? '');
  const [savedName, setSavedName] = useState(name);
  const [slug, setSlug] = useState(file.slug ?? suggestSlug(name, claimWords));
  const [savedSlug, setSavedSlug] = useState(file.slug);
  const [follows, setFollows] = useState(file.slug === null);
  const [activities, setActivities] = useState(initialActivities);
  // An activity an admin assigned is shown, but the seller has not asked for it yet: it is sent.
  const [savedActivities, setSavedActivities] = useState<ChosenActivities | null>(
    file.missing.includes('activity') ? null : initialActivities,
  );

  const asked = askedOf(file);
  const fixing = fix !== null;
  const { pending, problem, save, clear, goOn, focusKeys, leaveDialog } = useStepSave({
    step: 'store',
    version: file.version,
    csrfToken,
    inputs: isInput,
    unsaved: [
      name !== savedName,
      !follows && slug !== (savedSlug ?? ''),
      activities.main !== null && !same(activities, savedActivities ?? initialActivities),
    ].filter(Boolean).length,
    ...(fixing ? { next: SETUP_ROOT } : {}),
  });
  const guard = useWithdrawGuard(file.status === 'awaiting-review');
  useFocusFirstInvalid(formRef, focusKeys);
  useFocusAsked(formRef, fix);
  const { check, now, soon, stop } = useSlugCheck({
    value: slug,
    savedSlug,
    skip: (value) => claimWordsInSlug(value, claimWords).length > 0,
    csrfToken,
  });
  const limits = { min: SLUG_MIN, max: SLUG_MAX };

  function changeName(next: string) {
    setName(next);
    clear('storeName');
    if (!follows) return;
    setSlug(suggestSlug(next, claimWords));
    clear('slug');
  }

  function changeSlug(next: string) {
    setSlug(next);
    setFollows(false);
    clear('slug');
    soon(next);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    // A changed choice of activities alone never withdraws a waiting application.
    void guard.run(name !== savedName || slug !== (savedSlug ?? ''), persist);
  }

  async function persist() {
    stop();
    const hasChoices = choices.items.length > 0;
    const saved = await save(
      [
        {
          path: 'sellers/my-file/general',
          when: () => name.trim() !== '' && name !== savedName,
          // The whole group is replaced: the details of the step before go back as they are.
          body: { ...file.general, storeName: name },
          onSaved: () => setSavedName(name),
          holds: ({ general }) => sameText(name, general.storeName),
        },
        {
          path: 'sellers/my-file/slug',
          when: () => slug !== '' && slug !== savedSlug,
          body: { slug },
          onSaved: () => {
            setSavedSlug(slug);
            setFollows(false);
          },
          holds: (kept) => kept.slug === slug,
        },
        {
          path: 'sellers/my-file/activities',
          when: () => activities.main !== null && !same(activities, savedActivities),
          body: {
            mainActivityId: activities.main,
            extraActivityIds: activities.extras.filter((id) => id !== activities.main),
          },
          onSaved: () => setSavedActivities(activities),
          // Only the first choice raises the version, so only then can the new one be this save's.
          holds: ({ missing }) => savedActivities === null && !missing.includes('activity'),
        },
      ],
      {
        ...(name.trim() === '' ? { storeName: 'sellers.validation.required' } : {}),
        ...(slug === '' ? { slug: 'sellers.slug.required' } : {}),
        // With nothing to choose from the seller goes on with the other steps; this one stays open.
        ...(activities.main === null && hasChoices
          ? { mainActivityId: 'sellers.activity.main.required' }
          : {}),
      },
    );
    if (saved) goOn();
  }

  const nameError = problem?.fields['storeName'];
  const inName = claimWordsIn(name, claimWords);
  const nameStatus =
    nameError === undefined && inName.length > 0 ? (
      <FieldStatus tone="attention">
        {t('sellers.business.claim-word', { word: inName[0] ?? '' })}
      </FieldStatus>
    ) : undefined;

  const [inSlug] = claimWordsInSlug(slug, claimWords);
  const failure = problem?.fields['slug'];
  const slugError =
    inSlug !== undefined
      ? t('sellers.slug.claim-word', { word: inSlug })
      : // A suggestion that is still too short is no mistake of the seller.
        slug !== '' && !follows && !slugFormatOk(slug)
        ? t('sellers.error.slug.format', limits)
        : failure === undefined
          ? undefined
          : t(failure, limits);
  const code = check.kind === 'done' && check.slug === slug ? check.code : null;
  let slugStatus;
  if (check.kind === 'checking') {
    slugStatus = <FieldStatus tone="checking">{t('sellers.slug.status.checking')}</FieldStatus>;
  } else if (code === 'slug.available') {
    slugStatus = <FieldStatus tone="success">{t('sellers.slug.status.available')}</FieldStatus>;
  } else if (check.kind === 'failed') {
    slugStatus = (
      <FieldStatus tone={check.throttled ? 'critical' : 'info'}>
        {t(check.throttled ? 'sellers.slug.status.throttled' : 'sellers.slug.status.failed')}
      </FieldStatus>
    );
  } else if (code === 'slug.format') {
    slugStatus = (
      <FieldStatus tone="critical">{t('sellers.error.slug.format', limits)}</FieldStatus>
    );
  } else if (code === 'slug.taken' || code === 'slug.reserved') {
    slugStatus = <FieldStatus tone="critical">{t(`sellers.error.${code}`)}</FieldStatus>;
  } else if (follows && slug !== '') {
    slugStatus = <FieldStatus tone="info">{t('sellers.slug.suggested')}</FieldStatus>;
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate className={STEP_FORM}>
      {guard.dialog}
      {leaveDialog}
      <StepBody
        top={
          <>
            {guard.banner}
            {problem?.form ? <ProblemBanner message={t(problem.form.key)} /> : null}
          </>
        }
        aside={
          <StorePreview
            address={`${storefrontAddress ?? ''}${slug === '' ? '…' : slug}`}
            name={name}
          />
        }
      >
        <Card title={t('sellers.store.cards.name')}>
          <Pair>
            <AskedField part="store-name" asked={asked}>
              <TextField
                name="storeName"
                label={t('sellers.business.label.store-name')}
                help={t('sellers.business.help.store-name')}
                error={nameError === undefined ? undefined : t(nameError)}
                status={nameStatus}
                value={name}
                onChange={(event) => changeName(event.target.value)}
                onBlur={(event) => {
                  if (follows && !toSubmit(event)) now(slug);
                }}
                maxLength={100}
                autoComplete="off"
              />
            </AskedField>
            <AskedField part="slug" asked={asked}>
              <TextField
                name="slug"
                label={t('sellers.slug.label')}
                {...(storefrontAddress === null
                  ? {}
                  : { prefix: storefrontAddress, stackedPrefix: true })}
                help={`${t('sellers.slug.help', limits)} ${t('sellers.slug.help-later')}`}
                // The line keeps its place while it is empty, so that the card below stays where it is.
                status={
                  slugError === undefined ? <div className="min-h-10">{slugStatus}</div> : undefined
                }
                error={slugError}
                value={slug}
                onChange={(event) => changeSlug(event.target.value.toLowerCase())}
                onBlur={(event) => {
                  if (!toSubmit(event)) now(slug);
                }}
                maxLength={SLUG_MAX}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
              />
            </AskedField>
          </Pair>
        </Card>
        <Card title={t('sellers.store.cards.sells')}>
          <AskedField part="activity" asked={asked}>
            <ActivityFields
              choices={choices}
              chosen={activities}
              onChange={(next) => {
                setActivities(next);
                clear('mainActivityId', 'extraActivityIds');
              }}
              problems={problem?.fields ?? {}}
            />
          </AskedField>
        </Card>
      </StepBody>
      <StepActions step="store" pending={pending} fixing={fixing} />
    </form>
  );
}
