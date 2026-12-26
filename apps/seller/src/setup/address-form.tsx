'use client';

import { Banner, Card, CheckboxRow, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import { StepActions } from './step-actions.tsx';
import { browserZone, expectedZone, placeOfZone } from './store-time.ts';
import type { AddressSaved, FormDescriptors, MyFile, ZoneState } from './types.ts';
import { ProblemBanner } from './problem-banner.tsx';
import { useStepSave } from './use-step-save.ts';
import { useWithdrawGuard } from './use-withdraw-guard.tsx';

type AddressValues = Record<string, string>;
type Fields = FormDescriptors['address']['fields'];

const AUTOCOMPLETE: Readonly<Record<string, string>> = {
  line1: 'address-line1',
  line2: 'address-line2',
  suburb: 'address-level2',
  state: 'address-level1',
  postcode: 'postal-code',
};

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

/** Whether the file has the address as typed; an empty field is one the file leaves out. */
function sameAddress(typed: AddressValues, kept: Readonly<Record<string, string>> | null): boolean {
  return [...new Set([...Object.keys(typed), ...Object.keys(kept ?? {})])].every(
    (key) => (typed[key] ?? '').trim() === (kept?.[key] ?? ''),
  );
}

/** Step 3: where the store works from, which sets its area and its time. */
export function AddressForm({
  file,
  descriptors,
  csrfToken,
}: {
  readonly file: MyFile;
  readonly descriptors: FormDescriptors;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const formRef = useRef<HTMLFormElement>(null);
  const { fields, regionField, regions } = descriptors.address;
  const [address, setAddress] = useState(() => blankAddress(fields, file.address));
  const [differs, setDiffers] = useState(file.registeredAddress !== null);
  const [registered, setRegistered] = useState(() => blankAddress(fields, file.registeredAddress));
  // The zone the seller chose on this page; null: the one the address gives.
  const [zone, setZone] = useState<string | null>(null);
  const [choosingZone, setChoosingZone] = useState(false);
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
  const { pending, problem, save, clear, goOn, focusKeys, leaveDialog } = useStepSave({
    step: 'address',
    version: file.version,
    csrfToken,
    inputs: isInput,
    unsaved: current === savedAs ? 0 : 1,
  });
  const guard = useWithdrawGuard(file.status === 'awaiting-review');
  useFocusFirstInvalid(formRef, focusKeys);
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
  const unresolved = result !== null && !result.outside && result.timezone === null;

  function label(key: string, fallback: string): string {
    // The Market configuration names the text.
    // messages: sellers.address
    return t.has(key) ? t(key) : fallback;
  }

  function fieldError(prefix: string, key: string): string | undefined {
    const message = problem?.fields[`${prefix}.${key}`];
    return message === undefined ? undefined : t(message);
  }

  function renderFields(
    values: AddressValues,
    update: (next: AddressValues) => void,
    prefix: string,
  ) {
    const change = (key: string, value: string) => {
      update({ ...values, [key]: value });
      clear(`${prefix}.${key}`);
    };
    return fields.map((field) => {
      const common = {
        name: `${prefix}.${field.key}`,
        label: label(field.labelKey, field.key),
        error: fieldError(prefix, field.key),
        value: values[field.key] ?? '',
        maxLength: field.maxLength,
        autoComplete: AUTOCOMPLETE[field.key] ?? 'off',
      };
      if (field.key === regionField) {
        return (
          <Select
            key={field.key}
            name={common.name}
            label={common.label}
            error={common.error}
            value={common.value}
            placeholder={t('sellers.address.choose-region')}
            options={regions.map((value) => ({ value, label: value }))}
            autoComplete={common.autoComplete}
            onChange={(event) => change(field.key, event.target.value)}
          />
        );
      }
      return (
        <TextField
          key={field.key}
          {...common}
          optionalLabel={field.required ? undefined : t('sellers.optional')}
          onChange={(event) => change(field.key, event.target.value)}
        />
      );
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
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
    <form ref={formRef} onSubmit={submit} noValidate className="flex flex-col gap-5">
      {guard.banner}
      {guard.dialog}
      {leaveDialog}
      {problem?.form ? <ProblemBanner message={t(problem.form.key)} /> : null}
      <Card title={t('sellers.address.title')}>
        {renderFields(address, setAddress, 'address')}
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
              </button>
            ) : null}
          </div>
        )}
        <p className="text-sm text-fg-muted">{t('sellers.address.help.zone')}</p>
      </Card>
      <CheckboxRow
        label={t('sellers.address.different')}
        touch
        checked={differs}
        onChange={(event) => {
          setDiffers(event.target.checked);
          clear(...fields.map((field) => `registeredAddress.${field.key}`));
        }}
      />
      {differs ? (
        <Card title={t('sellers.address.registered-title')}>
          {renderFields(registered, setRegistered, 'registeredAddress')}
        </Card>
      ) : null}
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
      <StepActions step="address" pending={pending} />
    </form>
  );
}
