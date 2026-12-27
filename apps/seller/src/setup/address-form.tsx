'use client';

import { Banner, Card, CheckboxRow, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import { AddressFields, type AddressValues } from './address-fields.tsx';
import { StepActions } from './step-actions.tsx';
import { STEP_FORM, StepBody } from './step-layout.tsx';
import { SETUP_ROOT } from './steps.ts';
import { browserZone, expectedZone, placeOfZone } from './store-time.ts';
import type { AddressSaved, FormDescriptors, MyFile, ZoneState } from './types.ts';
import { sameAddress } from './kept.ts';
import { askedOf, type AskedPart } from './asked-changes.ts';
import { AskedField, useFocusAsked } from './asked-field.tsx';
import { ProblemBanner } from './problem-banner.tsx';
import { useAreaAnswer } from './use-area-answer.ts';
import { useStepSave } from './use-step-save.ts';
import { useWithdrawGuard } from './use-withdraw-guard.tsx';

type Prefix = 'address' | 'registeredAddress';
type Fields = FormDescriptors['address']['fields'];

const isInput = (path: string) =>
  path === 'timezone' || path.startsWith('address') || path.startsWith('registeredAddress');

function blankAddress(
  fields: Fields,
  from: Readonly<Record<string, string>> | null,
): AddressValues {
  return Object.fromEntries(fields.map((field) => [field.key, from?.[field.key] ?? '']));
}

/** The address is saved, but we are not there yet, or it gives no time zone. */
const needsReading = (answer: AddressSaved | null): boolean =>
  answer !== null && (answer.outsideServiceArea || answer.timezone === null);

/** Step 3: where the store works from, which sets its area and its time. */
export function AddressForm({
  file,
  descriptors,
  csrfToken,
  searchOn = false,
  fix = null,
}: {
  readonly file: MyFile;
  readonly descriptors: FormDescriptors;
  readonly csrfToken: string;
  /** Whether this panel has an address search (a Mapbox token for the Market). */
  readonly searchOn?: boolean;
  /** The part the seller opened from the list of what to change; it takes the focus. */
  readonly fix?: AskedPart | null;
}) {
  const t = useTranslations();
  const formRef = useRef<HTMLFormElement>(null);
  const { fields, regionField, postcodeField, postcodePattern } = descriptors.address;
  const [address, setAddress] = useState(() => blankAddress(fields, file.address));
  const [differs, setDiffers] = useState(file.registeredAddress !== null);
  const [registered, setRegistered] = useState(() => blankAddress(fields, file.registeredAddress));
  // The zone the seller chose on this page; null: the one the address gives.
  const [zone, setZone] = useState<string | null>(null);
  // Asked for the time zone: the list is open, if the address leaves a choice.
  const [choosingZone, setChoosingZone] = useState(
    fix === 'timezone' && file.zoneOptions.length > 1,
  );
  // Read after the first paint: the server does not know the browser's zone.
  const [hint, setHint] = useState<string | null | undefined>(undefined);
  useEffect(() => setHint(browserZone()), []);
  const [result, setResult] = useState<{
    outside: boolean;
    timezone: ZoneState | null;
    zoneOptions: readonly string[];
  } | null>(
    file.address === null
      ? null
      : {
          outside: file.outsideServiceArea === true,
          timezone: file.timezone,
          zoneOptions: file.zoneOptions,
        },
  );
  const current = JSON.stringify([address, differs ? registered : null, zone]);
  const [savedAs, setSavedAs] = useState(current);
  const asked = askedOf(file);
  const fixing = fix !== null;
  const { pending, problem, save, clear, goOn, focusKeys, leaveDialog } = useStepSave({
    step: 'address',
    version: file.version,
    csrfToken,
    inputs: isInput,
    unsaved: current === savedAs ? 0 : 1,
    ...(fixing ? { next: SETUP_ROOT } : {}),
  });
  const [tried, setTried] = useState(false);
  // The addresses picked in a search that are not in the fields yet: a save waits for them.
  const [filling, setFilling] = useState<ReadonlySet<string>>(new Set());
  // The addresses whose search box holds a text nobody picked: a save would take the fields below
  // it, so the first try says that instead.
  const unpicked = useRef(new Set<Prefix>());
  const [held, setHeld] = useState<{ prefix: Prefix; times: number } | null>(null);
  const waiting = pending || filling.size > 0;
  const postcode = (address[postcodeField] ?? '').trim();
  const whole = postcode !== '' && new RegExp(postcodePattern, 'u').test(postcode);
  const areaAnswer = useAreaAnswer(current !== savedAs && whole ? postcode : null);
  const guard = useWithdrawGuard(file.status === 'awaiting-review');
  useFocusFirstInvalid(formRef, focusKeys);
  // The time zone shows after the first paint.
  useFocusAsked(formRef, fix, hint !== undefined);
  // The list takes the place of the button that opened it, so it takes its focus too.
  useEffect(() => {
    if (choosingZone) formRef.current?.querySelector<HTMLElement>('[name="timezone"]')?.focus();
  }, [choosingZone]);

  const region = regionField === null ? null : (address[regionField] ?? '');
  const regionZones = region === null ? [] : (descriptors.timezones[region] ?? []);
  // The zones of the region as it stands now; the last save's options only before a region is chosen.
  const zoneChoices = regionZones.length > 0 ? regionZones : (result?.zoneOptions ?? []);
  const chosen = zone !== null && zoneChoices.includes(zone) ? zone : null;
  const storeZone = chosen ?? expectedZone(result?.timezone ?? null, zoneChoices, hint ?? null);
  const zoneError = problem?.fields['timezone'];
  const zoneAsked = asked.some(({ part }) => part === 'timezone');
  const unresolved = result !== null && !result.outside && result.timezone === null;

  function renderAddress(
    prefix: Prefix,
    values: AddressValues,
    update: (next: AddressValues) => void,
    texts: { readonly label: string; readonly byHandLabel: string },
  ) {
    return (
      <AddressFields
        format={descriptors.address}
        prefix={prefix}
        values={values}
        onChange={(next, keys) => {
          update(next);
          clear(...keys.map((key) => `${prefix}.${key}`));
        }}
        errorOf={(key) => {
          const message = problem?.fields[`${prefix}.${key}`];
          return message === undefined ? undefined : t(message);
        }}
        search={
          searchOn
            ? {
                ...texts,
                csrfToken,
                held: held?.prefix === prefix ? held.times : 0,
                onBusy: (busy) => markFilling(prefix, busy),
                onUnpicked: (is) => {
                  if (is) unpicked.current.add(prefix);
                  else unpicked.current.delete(prefix);
                },
              }
            : null
        }
        tried={tried}
      />
    );
  }

  function markFilling(prefix: string, busy: boolean) {
    setFilling((before) => {
      if (before.has(prefix) === busy) return before;
      const next = new Set(before);
      if (busy) next.add(prefix);
      else next.delete(prefix);
      return next;
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (waiting) return;
    const typed = { address, registeredAddress: registered };
    const stray = [...unpicked.current].find((prefix) =>
      Object.values(typed[prefix]).some((value) => value !== ''),
    );
    if (stray !== undefined) {
      unpicked.current.delete(stray);
      setHeld((before) => ({ prefix: stray, times: (before?.times ?? 0) + 1 }));
      return;
    }
    setTried(true);
    void guard.run(current !== savedAs, persist);
  }

  async function persist() {
    let answer: AddressSaved | null = null;
    const saved = await save(
      [
        {
          path: 'sellers/my-file/address',
          when: () => current !== savedAs || result === null,
          body: {
            address,
            registeredAddress: differs ? registered : null,
            ...(chosen === null ? {} : { timezone: chosen }),
            ...(hint === null || hint === undefined ? {} : { browserTimezone: hint }),
          },
          onSaved: (body: AddressSaved) => {
            answer = body;
            setResult({
              outside: body.outsideServiceArea,
              timezone: body.timezone,
              zoneOptions: body.zoneOptions,
            });
            setZone(null);
            setChoosingZone(false);
            setSavedAs(JSON.stringify([address, differs ? registered : null, null]));
          },
          holds: (kept) =>
            sameAddress(address, kept.address) &&
            sameAddress(differs ? registered : {}, kept.registeredAddress),
        },
      ],
      {},
    );
    // The two answers the seller has to read keep the page; the next press goes on.
    if (saved && !needsReading(answer)) goOn();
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
          <Card title={t('sellers.address.why.title')}>
            <p className="text-sm text-fg-muted">{t('sellers.address.why.body')}</p>
          </Card>
        }
      >
        {/* One card for a page this short: it takes the row on a very wide screen too. */}
        <div className="flex flex-col gap-4 md:gap-5 min-[125rem]:col-span-2">
          <Card title={t('sellers.address.title')}>
            <AskedField part="address" asked={asked}>
              {renderAddress('address', address, setAddress, {
                label: t('sellers.address.search.label'),
                byHandLabel: t('sellers.address.search.by-hand'),
              })}
            </AskedField>
            <AskedField part="timezone" asked={asked}>
              {hint === undefined || storeZone === null ? null : choosingZone || zoneError ? (
                <Select
                  name="timezone"
                  label={t('sellers.address.label.zone')}
                  error={zoneError ? t(zoneError) : undefined}
                  value={storeZone}
                  options={zoneChoices.map((value) => ({ value, label: placeOfZone(value) }))}
                  onChange={(event) => {
                    setZone(event.target.value);
                    clear('timezone');
                  }}
                />
              ) : (
                <div className="flex flex-wrap items-center gap-x-3">
                  <p className="text-fg">
                    {t('sellers.address.result.zone', { place: placeOfZone(storeZone) })}
                  </p>
                  {zoneChoices.length > 1 ? (
                    <button
                      type="button"
                      className="min-h-(--mp-size-control-sm) font-medium text-link underline-offset-2 hover:underline"
                      onClick={() => setChoosingZone(true)}
                    >
                      {t('sellers.address.change-zone')}
                      <span className="sr-only"> {t('sellers.address.label.zone')}</span>
                    </button>
                  ) : null}
                </div>
              )}
              {hint === undefined || storeZone === null ? null : (
                <p className="text-sm text-fg-muted">{t('sellers.address.help.zone')}</p>
              )}
              {zoneAsked && hint !== undefined && zoneChoices.length <= 1 ? (
                <p className="text-sm text-fg">{t('sellers.asked.zone-follows')}</p>
              ) : null}
            </AskedField>
            {result?.outside && current === savedAs ? (
              <Banner tone="attention" title={t('sellers.address.outside-title')}>
                {t('sellers.address.outside-body')}
              </Banner>
            ) : null}
            {unresolved && current === savedAs ? (
              <Banner tone="attention" title={t('sellers.address.unresolved-title')}>
                {t('sellers.address.unresolved-body')}
              </Banner>
            ) : null}
            {result && !result.outside && result.timezone && current === savedAs ? (
              <Banner tone="success">{t('sellers.address.result.in-area')}</Banner>
            ) : null}
            {areaAnswer === 'open' ? (
              <Banner tone="success">{t('sellers.address.result.in-area')}</Banner>
            ) : null}
            {areaAnswer === 'not-yet' ? (
              <Banner tone="attention" title={t('sellers.address.outside-title')}>
                {t('sellers.address.outside-before-save')}
              </Banner>
            ) : null}
          </Card>
          <AskedField part="registered-address" asked={asked}>
            <CheckboxRow
              label={t('sellers.address.different')}
              touch
              checked={differs}
              onChange={(event) => {
                setDiffers(event.target.checked);
                markFilling('registeredAddress', false);
                unpicked.current.delete('registeredAddress');
                setHeld(null);
                clear(...fields.map((field) => `registeredAddress.${field.key}`));
              }}
            />
            {differs ? (
              <Card title={t('sellers.address.registered-title')}>
                {renderAddress('registeredAddress', registered, setRegistered, {
                  label: t('sellers.address.search.registered-label'),
                  byHandLabel: t('sellers.address.search.registered-by-hand'),
                })}
              </Card>
            ) : null}
          </AskedField>
        </div>
      </StepBody>
      <StepActions step="address" fixing={fixing} pending={pending} waiting={filling.size > 0} />
    </form>
  );
}
