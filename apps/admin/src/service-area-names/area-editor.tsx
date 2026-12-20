'use client';

import {
  BackLink,
  Banner,
  Button,
  CheckboxRow,
  SaveBar,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingsPage,
  SettingsSection,
  SettingTextArea,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { AreaOutlinePreview } from './area-outline-preview.tsx';
import {
  AREA_CHECK_PATH,
  AREA_CODE_PATTERN,
  AREA_ENTRIES_MAX,
  AREA_ENTRY_MAX,
  AREA_FORM_NAME_MAX,
  AREAS_HREF,
  AREAS_PATH,
  areaPath,
  entriesOf,
  entryLabel,
  outlineOf,
  problemsOf,
  type AreaCheck,
  type AreaEntryProblem,
  type AreaForm,
  type AreaSaved,
} from './types.ts';

/** Control, format and private characters and line separators: the API refuses them in a name. */
const CONTROL = /[\p{C}\p{Zl}\p{Zp}]/u;

type Field = 'code' | 'name' | 'region' | 'postcodes';

/** What the last Check (or a refused save) said about the postcodes shown. */
interface Checked {
  /** The postcode box and region the answer is about: a change makes it out of date. */
  readonly text: string;
  readonly region: string;
  readonly result: AreaCheck;
}

/**
 * Add area and Edit area (ADR-0060 phase 3; design 4.2): a full page with the save bar. Name (the
 * English one; translations stay under Edit names), Code (fixed once saved), Region and Postcodes.
 * Check asks the server what the postcodes give: how many, which are refused and why (another
 * area holds them, outside the region, not a postcode), how many sellers an edit would move, and
 * the outline drawn from the bundled postal-area file. A new area starts with both switches off.
 * Fleets (phase 5; design 4.2 and card Q4): which city fleets serve the area, a multi-choice list
 * (checkboxes); a fleet the fleet settings switch off is marked "(off)" but can be chosen, and Australia
 * Post (outside the city areas) is never listed. They are saved with the area, under one code.
 * Saving asks for the admin's two-step code. Until sellers are moved automatically, an edit that
 * takes postcodes away from an area with sellers is refused, and the page says so.
 */
export function AreaEditor({
  initial,
  csrfToken,
}: {
  /** The area as read; for a new area the code is '' and the version 0. */
  readonly initial: AreaForm;
  readonly csrfToken: string;
}) {
  const t = useTranslations('serviceAreas.editor');
  const chrome = useSettingsChrome();
  const router = useRouter();
  const guarded = useGuardedCall();
  const creating = initial.version === 0;
  const initialText = initial.postcodes.map(entryLabel).join(', ');
  const initialRegion = initial.region ?? '';
  const [code, setCode] = useState(initial.code);
  const [name, setName] = useState(initial.name);
  const [region, setRegion] = useState(initialRegion);
  const [text, setText] = useState(initialText);
  const fleetOptions = initial.fleetOptions ?? [];
  const initialFleets = sortedFleets(initial.fleets ?? []);
  const [fleets, setFleets] = useState<readonly string[]>(initialFleets);
  const [touched, setTouched] = useState<ReadonlySet<Field>>(new Set());
  const [codeTaken, setCodeTaken] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [done, setDone] = useState(false);
  const inFlight = useRef(false);

  const entries = entriesOf(text);
  const trimmedName = name.trim();
  const rules: Record<Field, string | null> = {
    code: !creating
      ? null
      : code === ''
        ? 'code-required'
        : !AREA_CODE_PATTERN.test(code)
          ? 'code-invalid'
          : codeTaken
            ? 'code-taken'
            : null,
    name:
      trimmedName === ''
        ? 'name-required'
        : trimmedName.length > AREA_FORM_NAME_MAX || CONTROL.test(trimmedName)
          ? 'name-invalid'
          : null,
    region: initial.regions.length > 0 && region === '' ? 'region-required' : null,
    postcodes:
      entries.length === 0
        ? 'postcodes-required'
        : entries.length > AREA_ENTRIES_MAX
          ? 'postcodes-too-many'
          : entries.some((entry) => entry.length > AREA_ENTRY_MAX)
            ? 'postcodes-too-long'
            : null,
  };
  const errorOf = (field: Field) => {
    const rule = rules[field];
    if (rule === null || !touched.has(field)) return undefined;
    return t(`field.${rule}`, { max: field === 'name' ? AREA_FORM_NAME_MAX : AREA_ENTRIES_MAX });
  };
  const fieldErrors = (Object.keys(rules) as Field[]).filter((field) => rules[field] !== null);
  const changed = {
    code: creating && code !== initial.code,
    name: name !== initial.name,
    region: region !== initialRegion,
    postcodes: entriesOf(text).join(',') !== entriesOf(initialText).join(','),
    fleets: fleets.join(',') !== initialFleets.join(','),
  };
  const count = Object.values(changed).filter(Boolean).length;
  const current = checked !== null && checked.text === text && checked.region === region;
  const shownCheck = current ? checked.result : null;
  const touch = (...fields: Field[]) => setTouched((all) => new Set([...all, ...fields]));
  const edit = () => {
    setDone(false);
    setProblem(null);
  };

  function discard() {
    setCode(initial.code);
    setName(initial.name);
    setRegion(initialRegion);
    setText(initialText);
    setFleets(initialFleets);
    setTouched(new Set());
    setCodeTaken(false);
    setChecked(null);
    setProblem(null);
    setStale(false);
  }

  const form = () => ({
    name: trimmedName,
    region: region === '' ? null : region,
    postcodes: entries,
    // Sent only when the Market offers city fleets (phase 5); absent keeps the area's fleets.
    ...(fleetOptions.length > 0 ? { fleets: [...fleets] } : {}),
    note: null,
  });
  const toggleFleet = (fleet: string, on: boolean) => {
    setFleets((all) => sortedFleets(on ? [...all, fleet] : all.filter((one) => one !== fleet)));
    edit();
  };

  /** A refused answer as words; a session that ended goes to its page. */
  function reasonOf(failure: ApiFailure): string | null {
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return null;
    }
    const known: Readonly<Record<string, string>> = {
      'conflict.stale': 'stale',
      'service-area.not-found': 'not-found',
      'service-area.postcodes-refused': 'postcodes-refused',
      'service-area.outline-too-large': 'too-large',
      'service-area.sellers-would-move': 'sellers-would-move',
      'second-factor.enrolment-required': 'enrol',
      'request.csrf': 'csrf',
      'request.throttled': 'throttled',
      'access.denied': 'denied',
      'validation.failed': 'invalid',
    };
    const key =
      known[failure.code] ??
      (failure.status === 403
        ? 'denied'
        : failure.status === 503 || failure.status === 0
          ? 'unavailable'
          : 'unknown');
    const details = (failure.details ?? {}) as Record<string, unknown>;
    return t(`error.${key}`, {
      sellers: typeof details['sellerCount'] === 'number' ? details['sellerCount'] : 0,
      points: typeof details['points'] === 'number' ? details['points'] : 0,
      areas: typeof details['postalAreas'] === 'number' ? details['postalAreas'] : 0,
    });
  }

  async function check() {
    touch('name', 'region', 'postcodes');
    if (rules.name !== null || rules.region !== null || rules.postcodes !== null) return;
    if (inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    setProblem(null);
    try {
      const sentText = text;
      const sentRegion = region;
      const answer = await callApi<unknown>(
        'POST',
        AREA_CHECK_PATH,
        { ...form(), ...(creating ? {} : { code: initial.code }) },
        csrfToken,
      );
      if (!answer.ok) {
        const reason = reasonOf(answer.failure);
        if (reason !== null) setProblem(reason);
        return;
      }
      const body = answer.body as Record<string, unknown>;
      setChecked({
        text: sentText,
        region: sentRegion,
        result: {
          entries: Array.isArray(body['entries']) ? (body['entries'] as string[]) : [],
          postcodeCount: typeof body['postcodeCount'] === 'number' ? body['postcodeCount'] : 0,
          problems: problemsOf(body['problems']),
          sellerCount: typeof body['sellerCount'] === 'number' ? body['sellerCount'] : 0,
          shrinks: body['shrinks'] === true,
          movesSellers: body['movesSellers'] === true,
          outline: outlineOf(body['outline']),
        },
      });
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  }

  async function save() {
    touch('code', 'name', 'region', 'postcodes');
    if (fieldErrors.length > 0 || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setProblem(null);
    try {
      const answer = creating
        ? await guarded<AreaSaved>('POST', AREAS_PATH, { code, ...form() }, csrfToken)
        : await guarded<AreaSaved>(
            'PUT',
            areaPath(initial.code),
            { ...form(), expectedVersion: initial.version },
            csrfToken,
          );
      if (answer.ok) {
        setDone(true);
        toast.success(
          creating
            ? t('saved.created', { name: trimmedName })
            : answer.body.changed
              ? t('saved.changed', { name: trimmedName })
              : t('saved.unchanged'),
        );
        router.push(AREAS_HREF);
        router.refresh();
        return;
      }
      if (isStepUpCancelled(answer)) return;
      const { failure } = answer;
      if (failure.code === 'service-area.code-taken') {
        setCodeTaken(true);
        touch('code');
        return;
      }
      if (failure.code === 'service-area.postcodes-refused') {
        // The refused entries show under the box, as after a Check.
        const problems = problemsOf(failure.details?.problems);
        setChecked((last) => ({
          text,
          region,
          result: {
            ...(last?.result ?? emptyCheck),
            problems,
          },
        }));
      }
      if (failure.code === 'conflict.stale' || failure.code === 'service-area.not-found') {
        setStale(true);
      }
      const reason = reasonOf(failure);
      if (reason !== null) setProblem(reason);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const problemLine = (entry: AreaEntryProblem) =>
    t(`problem.${entry.code}`, {
      entry: entryLabel(entry.entry),
      area: entry.area ?? '',
      region: region === '' ? '-' : region,
    });

  const banners = [
    stale ? (
      <Banner key="stale" tone="attention">
        <div className="flex flex-wrap items-center gap-3">
          <span>{t('stale')}</span>
          <Button variant="secondary" onClick={() => router.refresh()}>
            {t('reload')}
          </Button>
        </div>
      </Banner>
    ) : null,
    problem === null || stale ? null : (
      <Banner key="problem" tone="critical">
        {problem}
      </Banner>
    ),
  ].filter((node) => node !== null);

  const title = creating ? t('title-create') : t('title-edit', { name: initial.name });

  return (
    <div className="flex flex-col gap-2">
      <BackLink href={AREAS_HREF} label={t('back')} />
      <SettingsPage
        title={title}
        banner={
          banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
        }
        onSubmit={() => void save()}
        dirty={!done && count > 0}
        dirtyCount={count}
        leave={chrome.leave}
        saveBar={
          <SaveBar
            {...chrome.saveBar({
              count,
              // A current Check that refuses the list counts too, so Save stays off until it is fixed.
              errorCount:
                [...touched].filter((field) => rules[field] !== null).length +
                (shownCheck !== null && checkBlocks(shownCheck) ? 1 : 0),
              saving,
              onDiscard: discard,
              saveLabel: creating ? t('create') : t('save'),
            })}
            // A new area is unsaved by definition: the bar shows before anything is typed.
            {...(creating ? { emptySummary: t('new-empty') } : {})}
          />
        }
      >
        <SettingsSection title={t('section-area')}>
          <SettingRow
            label={t('name')}
            help={t('name-help')}
            changed={changed.name}
            error={errorOf('name')}
          >
            <SettingInput
              value={name}
              maxLength={AREA_FORM_NAME_MAX + 20}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value);
                edit();
              }}
              onBlur={() => touch('name')}
            />
          </SettingRow>
          <SettingRow
            label={t('code')}
            help={creating ? t('code-help-create') : t('code-help-fixed')}
            changed={changed.code}
            error={errorOf('code')}
            disabled={!creating}
          >
            <SettingInput
              value={code}
              dir="ltr"
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setCode(event.target.value.toLowerCase());
                setCodeTaken(false);
                edit();
              }}
              onBlur={() => touch('code')}
            />
          </SettingRow>
          {initial.regions.length === 0 ? null : (
            <SettingRow
              label={t('region')}
              help={t('region-help')}
              changed={changed.region}
              error={errorOf('region')}
            >
              <SettingSelect
                value={region}
                placeholder={t('region-pick')}
                options={initial.regions.map((value) => ({ value, label: value }))}
                onChange={(event) => {
                  setRegion(event.target.value);
                  touch('region');
                  edit();
                }}
              />
            </SettingRow>
          )}
        </SettingsSection>
        <SettingsSection title={t('section-postcodes')} description={t('postcodes-intro')}>
          <SettingRow
            label={t('postcodes')}
            help={t('postcodes-help', { max: AREA_ENTRIES_MAX })}
            changed={changed.postcodes}
            error={errorOf('postcodes')}
          >
            <SettingTextArea
              value={text}
              rows={4}
              dir="ltr"
              spellCheck={false}
              onChange={(event) => {
                setText(event.target.value);
                edit();
              }}
              onBlur={() => touch('postcodes')}
            />
          </SettingRow>
          <div className="flex flex-col gap-4 px-5 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                onClick={() => void check()}
                loading={checking}
                loadingLabel={t('checking')}
                disabled={saving}
              >
                {t('check')}
              </Button>
              <span className="text-sm text-fg-muted" aria-live="polite">
                {checked !== null && !current ? t('check-outdated') : null}
              </span>
            </div>
            {shownCheck === null ? null : (
              <CheckResult
                result={shownCheck}
                creating={creating}
                region={region}
                problemLine={problemLine}
                name={trimmedName === '' ? code : trimmedName}
              />
            )}
          </div>
        </SettingsSection>
        {fleetOptions.length === 0 ? null : (
          <SettingsSection title={t('section-fleets')} description={t('fleets-intro')}>
            <fieldset className="m-0 flex flex-col gap-3 border-0 px-5 py-4">
              <legend className="sr-only">{t('fleets-label')}</legend>
              {fleetOptions.map((fleet) => (
                <div key={fleet.code}>
                  <CheckboxRow
                    touch
                    label={fleet.enabled ? fleet.name : t('fleet-off-name', { name: fleet.name })}
                    {...(fleet.enabled ? {} : { help: t('fleet-off') })}
                    checked={fleets.includes(fleet.code)}
                    disabled={saving}
                    onChange={(event) => toggleFleet(fleet.code, event.target.checked)}
                  />
                </div>
              ))}
              <p className="m-0 text-sm text-fg-muted">{t('fleets-outside')}</p>
              {/* Announced when the last fleet is taken away; a new area starts with none, so it
                  gets a plain note, not a warning. */}
              <div role="status" aria-live="polite">
                {fleets.length === 0 ? (
                  creating ? (
                    <p className="m-0 text-sm text-fg-secondary">{t('fleets-none-new')}</p>
                  ) : (
                    <Banner tone="attention">{t('fleets-none')}</Banner>
                  )
                ) : null}
              </div>
            </fieldset>
          </SettingsSection>
        )}
        {creating ? <p className="m-0 text-sm text-fg-muted">{t('starts-off')}</p> : null}
        <p className="m-0 text-sm text-fg-muted">{t('code-asked')}</p>
      </SettingsPage>
    </div>
  );
}

/**
 * Fleet codes in one order (by code unit), so a list compares by its content: both the list as read
 * and the list as edited pass through here, whatever order the API answered in.
 */
const sortedFleets = (codes: readonly string[]): readonly string[] =>
  [...new Set(codes)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** A Check answer the server would refuse to save: refused entries, moved sellers, too large. */
const checkBlocks = (check: AreaCheck) =>
  check.problems.length > 0 || check.movesSellers || check.outline?.tooLarge === true;

const emptyCheck: AreaCheck = {
  entries: [],
  postcodeCount: 0,
  problems: [],
  sellerCount: 0,
  shrinks: false,
  movesSellers: false,
  outline: null,
};

function CheckResult({
  result,
  creating,
  region,
  name,
  problemLine,
}: {
  readonly result: AreaCheck;
  readonly creating: boolean;
  readonly region: string;
  readonly name: string;
  readonly problemLine: (entry: AreaEntryProblem) => string;
}) {
  const t = useTranslations('serviceAreas.editor');
  const { outline } = result;
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      {result.problems.length === 0 ? (
        <p className="m-0 font-medium text-success-fg">
          {region === ''
            ? t('result.ok', { count: result.postcodeCount })
            : t('result.ok-region', { count: result.postcodeCount, region })}
        </p>
      ) : (
        <Banner tone="critical">
          <div className="flex flex-col gap-1">
            <span>{t('result.problems', { count: result.problems.length })}</span>
            <ul className="m-0 list-disc ps-5">
              {result.problems.map((entry) => (
                <li key={`${entry.entry}:${entry.code}:${entry.area ?? ''}`} dir="auto">
                  {problemLine(entry)}
                </li>
              ))}
            </ul>
          </div>
        </Banner>
      )}
      {creating ? null : (
        <p className="m-0 text-sm">
          {result.shrinks
            ? t('result.sellers-move', { count: result.sellerCount })
            : t('result.sellers-stay', { count: result.sellerCount })}
        </p>
      )}
      {result.movesSellers ? (
        <Banner tone="attention">{t('result.moves-refused', { count: result.sellerCount })}</Banner>
      ) : null}
      {result.problems.length > 0 ? null : outline === null ? (
        <p className="m-0 text-sm text-fg-muted">{t('result.no-outline')}</p>
      ) : (
        <>
          <p className="m-0 text-sm text-fg-muted">
            {t('result.outline', { areas: outline.postalAreas, points: outline.points })}
          </p>
          {outline.tooLarge && outline.boundary.coordinates.length === 0 ? null : (
            <AreaOutlinePreview
              boundary={outline.boundary}
              label={t('result.outline-label', { name })}
              caption={t('result.source', {
                name: outline.source.name,
                licence: outline.source.licence,
              })}
            />
          )}
          {outline.tooLarge ? (
            <Banner tone="critical">
              {t('error.too-large', { points: outline.points, areas: outline.postalAreas })}
            </Banner>
          ) : null}
        </>
      )}
    </div>
  );
}
