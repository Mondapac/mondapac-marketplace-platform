'use client';

import {
  Badge,
  Button,
  CheckboxRow,
  Dialog,
  SettingCheckbox,
  SettingInput,
  SettingRow,
  SettingsSection,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  BOUNDS,
  COUNTRY,
  E164,
  EMAIL,
  GA4,
  hasForbiddenText,
  POSTCODE,
  textLength,
  VERIFICATION,
  type ManageSettings,
  type SeoAnswer,
} from './types.ts';

// The protected cards of the SEO tab (phase 3): the indexing switch, Business details and
// Verification & analytics. They change only the tab's draft; the tab's one save bar writes them
// with `PUT storefront/admin/seo/protected`, which asks for the admin's two-step code.

const P = 'seo-settings';

/** The protected fields as the admin types them: an empty text is "not set". */
export interface ManageDraft {
  readonly indexing: 'on' | 'off';
  readonly tradingName: string;
  readonly legalName: string;
  readonly street: string;
  readonly city: string;
  readonly state: string;
  readonly postcode: string;
  readonly country: string;
  readonly contactEmail: string;
  readonly contactPhone: string;
  readonly googleVerification: string;
  readonly bingVerification: string;
  readonly analyticsId: string;
}

export const MANAGE_TEXT_KEYS = [
  'tradingName',
  'legalName',
  'street',
  'city',
  'state',
  'postcode',
  'country',
  'contactEmail',
  'contactPhone',
  'googleVerification',
  'bingVerification',
  'analyticsId',
] as const;
export type ManageTextKey = (typeof MANAGE_TEXT_KEYS)[number];

export function manageDraftOf(m: ManageSettings): ManageDraft {
  return {
    indexing: m.indexing,
    tradingName: m.tradingName ?? '',
    legalName: m.legalName ?? '',
    street: m.postalAddress?.street ?? '',
    city: m.postalAddress?.city ?? '',
    state: m.postalAddress?.state ?? '',
    postcode: m.postalAddress?.postcode ?? '',
    country: m.postalAddress?.country ?? '',
    contactEmail: m.contactEmail ?? '',
    contactPhone: m.contactPhone ?? '',
    googleVerification: m.googleVerification ?? '',
    bingVerification: m.bingVerification ?? '',
    analyticsId: m.analyticsId ?? '',
  };
}

/**
 * A text as the API stores it: trimmed and NFC; the email in lower case, the country code and
 * the GA4 id in upper case. Comparing stored forms keeps a save that the API normalised from
 * looking unsaved.
 */
export function normalised(key: ManageTextKey, text: string): string {
  const value = text.normalize('NFC').trim();
  if (key === 'contactEmail') return value.toLowerCase();
  if (key === 'country' || key === 'analyticsId') return value.toUpperCase();
  return value;
}

export function sameManage(a: ManageDraft, b: ManageDraft): boolean {
  return (
    a.indexing === b.indexing &&
    MANAGE_TEXT_KEYS.every((key) => normalised(key, a[key]) === normalised(key, b[key]))
  );
}

const ADDRESS_KEYS = ['street', 'city', 'state', 'postcode', 'country'] as const;

/**
 * The body of `PUT .../protected`: every protected field. `logo` and `abn` go back as they were
 * saved (not edited here, decision Q1).
 */
export function manageBody(draft: ManageDraft, saved: ManageSettings): ManageSettings {
  const value = (key: ManageTextKey): string | null => {
    const text = normalised(key, draft[key]);
    return text === '' ? null : text;
  };
  const anyAddress = ADDRESS_KEYS.some((key) => draft[key].trim() !== '');
  return {
    indexing: draft.indexing,
    logo: saved.logo,
    tradingName: value('tradingName'),
    legalName: value('legalName'),
    abn: saved.abn,
    postalAddress: anyAddress
      ? {
          street: normalised('street', draft.street),
          city: normalised('city', draft.city),
          state: normalised('state', draft.state),
          postcode: normalised('postcode', draft.postcode),
          country: normalised('country', draft.country),
        }
      : null,
    contactEmail: value('contactEmail'),
    contactPhone: value('contactPhone'),
    googleVerification: value('googleVerification'),
    bingVerification: value('bingVerification'),
    analyticsId: value('analyticsId'),
  };
}

/** The protected fields that fail the API's rules, by draft key (the address all or nothing). */
export function manageProblems(d: ManageDraft): readonly ManageTextKey[] {
  const out: ManageTextKey[] = [];
  const text = (key: ManageTextKey, max: number, min = 0) => {
    const value = d[key].trim();
    if (value === '' && min === 0) return;
    const length = textLength(value);
    if (length < Math.max(min, 1) || length > max || hasForbiddenText(value)) out.push(key);
  };
  text('tradingName', BOUNDS.tradingName);
  text('legalName', BOUNDS.legalName);
  const anyAddress = ADDRESS_KEYS.some((key) => d[key].trim() !== '');
  if (anyAddress) {
    text('street', BOUNDS.street, 1);
    text('city', BOUNDS.city, 1);
    text('state', BOUNDS.state, 1);
    if (!POSTCODE.test(d.postcode.trim())) out.push('postcode');
    if (!COUNTRY.test(normalised('country', d.country))) out.push('country');
  }
  const pattern = (key: ManageTextKey, rule: RegExp, max = Infinity) => {
    const value = normalised(key, d[key]);
    if (value !== '' && (!rule.test(value) || value.length > max)) out.push(key);
  };
  pattern('contactEmail', EMAIL, BOUNDS.contactEmail);
  pattern('contactPhone', E164);
  pattern('googleVerification', VERIFICATION);
  pattern('bingVerification', VERIFICATION);
  pattern('analyticsId', GA4);
  return out;
}

/** The launch checklist an admin ticks before turning indexing on (design v3, Status card). */
export const LAUNCH_CHECKS = ['catalogue', 'texts', 'business', 'search-console'] as const;

interface Live {
  has(key: string): boolean;
  touch(key: string): void;
}

interface CardsProps {
  readonly draft: ManageDraft;
  readonly saved: ManageDraft;
  readonly answer: SeoAnswer;
  readonly canManage: boolean;
  readonly live: Live;
  readonly onChange: (patch: Partial<ManageDraft>) => void;
}

/** The Status card: where indexing stands, and the switch for an admin who manages it. */
export function IndexingCard({ draft, saved, answer, canManage, onChange }: CardsProps) {
  const t = useTranslations();
  const [asking, setAsking] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const state = answer.settings.indexing;
  // The switch can open the index only where the API lets it (no sample data).
  const locked = answer.sampleDataLock && draft.indexing === 'off';
  const effective = state === 'on' && answer.envCeiling === 'on' && !answer.sampleDataLock;

  function close() {
    setAsking(false);
    setTicked(new Set());
  }

  return (
    <SettingsSection title={t(`${P}.status.title`)} description={t(`${P}.status.intro`)}>
      <div className="flex flex-col gap-2 px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{t(`${P}.status.indexing`)}</span>
          <Badge tone={state === 'on' ? 'success' : 'neutral'}>{t(`${P}.status.${state}`)}</Badge>
          {state === 'on' && !effective ? (
            <Badge tone="attention">{t(`${P}.status.not-in-force`)}</Badge>
          ) : null}
        </div>
        <p className="text-fg-secondary">
          {state === 'on' ? t(`${P}.status.on-text`) : t(`${P}.status.off-text`)}
        </p>
        {answer.sampleDataLock && !canManage ? (
          <p className="text-fg-muted">{t(`${P}.status.sample`)}</p>
        ) : null}
        {answer.envCeiling === 'off' ? (
          <p className="text-fg-muted">{t(`${P}.status.ceiling`)}</p>
        ) : null}
      </div>
      {canManage ? (
        <SettingRow
          id="setting-indexing"
          settingId="indexing"
          label={t(`${P}.field.indexing`)}
          help={locked ? t(`${P}.status.sample`) : t(`${P}.status.switch-help`)}
          changed={draft.indexing !== saved.indexing}
          disabled={locked}
        >
          <SettingCheckbox
            checked={draft.indexing === 'on'}
            text={t(`${P}.status.${draft.indexing === 'on' ? 'switch-text' : 'switch-text-off'}`)}
            onChange={(event) => {
              if (!event.target.checked) onChange({ indexing: 'off' });
              // Back to the saved `on` needs no checklist again.
              else if (saved.indexing === 'on') onChange({ indexing: 'on' });
              else setAsking(true);
            }}
          />
        </SettingRow>
      ) : null}
      <Dialog
        open={asking}
        title={t(`${P}.launch.title`)}
        onClose={close}
        actions={
          <>
            <Button variant="secondary" onClick={close}>
              {t(`${P}.launch.cancel`)}
            </Button>
            <Button
              disabled={ticked.size < LAUNCH_CHECKS.length}
              aria-describedby="seo-launch-note"
              onClick={() => {
                onChange({ indexing: 'on' });
                close();
              }}
            >
              {t(`${P}.launch.confirm`)}
            </Button>
          </>
        }
        actionsNote={
          ticked.size < LAUNCH_CHECKS.length ? (
            <span id="seo-launch-note">{t(`${P}.launch.tick-all`)}</span>
          ) : null
        }
      >
        <div className="flex flex-col gap-4">
          <p>{t(`${P}.launch.intro`)}</p>
          {LAUNCH_CHECKS.map((check) => (
            <CheckboxRow
              key={check}
              label={t(`${P}.launch.check.${check}`)}
              checked={ticked.has(check)}
              onChange={(event) =>
                setTicked((current) => {
                  const next = new Set(current);
                  if (event.target.checked) next.add(check);
                  else next.delete(check);
                  return next;
                })
              }
            />
          ))}
          <p className="text-fg-muted">{t(`${P}.launch.save-note`)}</p>
        </div>
      </Dialog>
    </SettingsSection>
  );
}

function TextRow({
  name,
  draft,
  saved,
  canManage,
  live,
  onChange,
  ltr = false,
  inputMode,
  maxLength,
  help,
}: CardsProps & {
  readonly name: ManageTextKey;
  readonly ltr?: boolean;
  readonly inputMode?: 'email' | 'tel' | 'text';
  readonly maxLength: number;
  readonly help?: string;
}) {
  const t = useTranslations();
  return (
    <SettingRow
      id={`setting-${name}`}
      settingId={name}
      label={t(`${P}.field.${name}`)}
      help={help}
      error={live.has(name) ? t(`${P}.invalid.${name}`) : undefined}
      changed={draft[name].trim() !== saved[name].trim()}
      disabled={!canManage}
    >
      <SettingInput
        name={name}
        autoComplete="off"
        {...(ltr ? { dir: 'ltr' } : {})}
        {...(inputMode === undefined ? {} : { inputMode })}
        maxLength={maxLength}
        value={draft[name]}
        onChange={(event) => onChange({ [name]: event.target.value })}
        onBlur={() => live.touch(name)}
      />
    </SettingRow>
  );
}

/** Business details: the facts of the store's OnlineStore markup (protected). */
export function BusinessCard(props: CardsProps) {
  const t = useTranslations();
  const row = (
    name: ManageTextKey,
    maxLength: number,
    extra: { ltr?: boolean; inputMode?: 'email' | 'tel'; help?: string } = {},
  ) => <TextRow key={name} {...props} name={name} maxLength={maxLength} {...extra} />;
  return (
    <SettingsSection
      title={t(`${P}.business.title`)}
      description={`${t(`${P}.business.intro`)}${props.canManage ? '' : ` ${t(`${P}.manage-only`)}`}`}
    >
      {row('legalName', BOUNDS.legalName + 40, { help: t(`${P}.business.legal-help`) })}
      {row('tradingName', BOUNDS.tradingName + 40, { help: t(`${P}.business.trading-help`) })}
      {row('street', BOUNDS.street + 40, { help: t(`${P}.business.address-help`) })}
      {row('city', BOUNDS.city + 20)}
      {row('state', BOUNDS.state + 10)}
      {row('postcode', 20, { ltr: true })}
      {row('country', 2, { ltr: true, help: t(`${P}.business.country-help`) })}
      {row('contactEmail', BOUNDS.contactEmail, { ltr: true, inputMode: 'email' })}
      {row('contactPhone', 20, {
        ltr: true,
        inputMode: 'tel',
        help: t(`${P}.business.phone-help`),
      })}
      <p className="px-5 py-4 text-sm text-fg-muted">{t(`${P}.business.elsewhere`)}</p>
    </SettingsSection>
  );
}

/** Verification & analytics: the search engines' site codes and the GA4 measurement id. */
export function ToolsCard(props: CardsProps) {
  const t = useTranslations();
  return (
    <SettingsSection
      title={t(`${P}.tools.title`)}
      description={`${t(`${P}.tools.intro`)}${props.canManage ? '' : ` ${t(`${P}.manage-only`)}`}`}
    >
      <TextRow
        {...props}
        name="googleVerification"
        ltr
        maxLength={120}
        help={t(`${P}.tools.google-help`)}
      />
      <TextRow
        {...props}
        name="bingVerification"
        ltr
        maxLength={120}
        help={t(`${P}.tools.bing-help`)}
      />
      <TextRow
        {...props}
        name="analyticsId"
        ltr
        maxLength={20}
        help={t(`${P}.tools.analytics-help`)}
      />
    </SettingsSection>
  );
}
