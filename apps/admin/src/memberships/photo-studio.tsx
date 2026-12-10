'use client';

import {
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  Select,
  SettingsDrawer,
  SettingsSection,
  TextAreaField,
  TextField,
} from '@mondapac/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useDrawerLabels } from '../settings/drawer-labels.ts';
import { endsAtOf } from './form.ts';
import {
  CUTOUT_MODES,
  OVERRIDES_PATH,
  PHOTO_STUDIO_KEY,
  photoStudioOf,
  planEntitlementPath,
  type CutoutMode,
  type Override,
  type Plan,
  type PlanEntitlement,
  type PhotoStudioLimits,
  type PhotoStudioValue,
} from './types.ts';
import { useMembershipWrite } from './use-write.ts';

// The photo studio's background removal by membership plan (photo studio phase 2d, design section
// 15): Automatic cuts out every new photo, Manual only the photos the seller asks for, Off never.
// The rest of the studio (retouch, white frame, sizes) is for every seller. Once the month's
// photos are used, new photos stay on the white frame (owner decision Q11). The Market's own
// cutout switch on Settings › Photo studio comes first.

const REASON_MAX = 500;

/** What the fields hold while typed. */
export interface PhotoStudioForm {
  readonly cutoutMode: CutoutMode;
  readonly cutoutsPerMonth: string;
}

export function photoFormOf(value: PhotoStudioValue | null): PhotoStudioForm {
  return value === null
    ? { cutoutMode: 'off', cutoutsPerMonth: '0' }
    : { cutoutMode: value.cutoutMode, cutoutsPerMonth: String(value.cutoutsPerMonth) };
}

/** The whole value to send, or null when the count is out of range (the API checks again). */
export function photoValueOf(
  form: PhotoStudioForm,
  limits: PhotoStudioLimits,
): PhotoStudioValue | null {
  const trimmed = form.cutoutsPerMonth.trim();
  if (!/^[0-9]{1,9}$/.test(trimmed)) return null;
  const count = Number(trimmed);
  if (count > limits.cutoutsPerMonth) return null;
  return { cutoutMode: form.cutoutMode, cutoutsPerMonth: count, whenLimitReached: 'no-cutout' };
}

const samePhotoForm = (a: PhotoStudioForm, b: PhotoStudioForm) =>
  a.cutoutMode === b.cutoutMode && a.cutoutsPerMonth === b.cutoutsPerMonth;

/** One short line for a value, e.g. "Automatic, 300 photos a month". */
export function usePhotoSummary() {
  const t = useTranslations('memberships');
  return (value: PhotoStudioValue | null): string =>
    value === null || value.cutoutMode === 'off'
      ? t('photo.value.none')
      : t('photo.value.summary', {
          mode: t(`photo.mode.${value.cutoutMode}`),
          count: value.cutoutsPerMonth,
        });
}

/** The mode as a badge: Automatic green, Manual blue, Off grey. */
export function CutoutModeBadge({ value }: { readonly value: PhotoStudioValue | null }) {
  const t = useTranslations('memberships');
  const mode = value?.cutoutMode ?? 'off';
  const tone = mode === 'automatic' ? 'success' : mode === 'manual' ? 'info' : 'neutral';
  return <Badge tone={tone}>{t(`photo.mode.${mode}`)}</Badge>;
}

/** The mode and the photos a month, shared by the plan drawer and the override drawer. */
export function PhotoStudioFields({
  form,
  countError,
  limits,
  disabled,
  onChange,
}: {
  readonly form: PhotoStudioForm;
  readonly countError: boolean;
  readonly limits: PhotoStudioLimits;
  readonly disabled?: boolean;
  readonly onChange: (next: PhotoStudioForm) => void;
}) {
  const t = useTranslations('memberships');
  const max = limits.cutoutsPerMonth;
  const off = form.cutoutMode === 'off';
  return (
    <div className="flex flex-col gap-4">
      <Select
        label={t('photo.field.mode')}
        help={t(`photo.mode-help.${form.cutoutMode}`)}
        value={form.cutoutMode}
        disabled={disabled}
        options={CUTOUT_MODES.map((mode) => ({ value: mode, label: t(`photo.mode.${mode}`) }))}
        onChange={(event) => {
          const mode = event.target.value as CutoutMode;
          onChange({
            ...form,
            cutoutMode: mode,
            cutoutsPerMonth: mode === 'off' ? '0' : form.cutoutsPerMonth,
          });
        }}
      />
      <TextField
        name="cutoutsPerMonth"
        label={t('photo.field.count')}
        help={t('photo.field.count-help', { max })}
        inputMode="numeric"
        autoComplete="off"
        dir="ltr"
        disabled={disabled === true || off}
        value={off ? '0' : form.cutoutsPerMonth}
        error={countError ? t('photo.error.count', { max }) : undefined}
        onChange={(event) => onChange({ ...form, cutoutsPerMonth: event.target.value })}
      />
      <p className="text-sm text-fg-muted">{t('photo.limit-reached')}</p>
    </div>
  );
}

/**
 * Settings › Membership plans, Photo studio section: what each plan gives for background removal,
 * its default until a senior admin first changes it, and Edit with the manage key.
 */
export function PhotoStudioPlansSection({
  plans,
  canManage,
  onEdit,
}: {
  readonly plans: readonly Plan[];
  readonly canManage: boolean;
  readonly onEdit: (plan: Plan) => void;
}) {
  const t = useTranslations('memberships');
  const format = useFormatter();
  return (
    <SettingsSection title={t('photo.section')} description={t('photo.intro')}>
      <div className="relative overflow-x-auto">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('photo.section')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              {(['plan', 'mode', 'count'] as const).map((col) => (
                <th key={col} scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                  {t(`photo.col.${col}`)}
                </th>
              ))}
              {canManage ? (
                <th scope="col" className={`${CARD_TABLE.actionsHead} lg:w-auto!`}>
                  <span className="sr-only">{t('col.actions')}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {plans.map((plan) => {
              const entitlement = photoStudioOf(plan);
              const value = entitlement?.value ?? null;
              return (
                <tr key={plan.code} className={CARD_TABLE.row}>
                  <td className={`${CARD_TABLE.cell} min-w-0`}>
                    <span className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
                      <span className="font-medium">{plan.name}</span>
                      {entitlement?.isDefault === true ? (
                        <Badge tone="neutral">{t('photo.default-value')}</Badge>
                      ) : null}
                    </span>
                  </td>
                  <td className={CARD_TABLE.corner}>
                    <CutoutModeBadge value={value} />
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('photo.col.count')}>
                    {value === null || value.cutoutMode === 'off'
                      ? '-'
                      : format.number(value.cutoutsPerMonth)}
                  </td>
                  {canManage ? (
                    <td className={`${CARD_TABLE.actions} whitespace-nowrap lg:w-auto!`}>
                      <Button
                        variant="secondary"
                        aria-label={t('photo.edit-label', { plan: plan.name })}
                        onClick={() => onEdit(plan)}
                      >
                        {t('plans.edit')}
                      </Button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SettingsSection>
  );
}

/**
 * What one plan gives for the photo studio. The whole value is sent with the version shown (0
 * while the plan still has its default); a stale save re-reads the plans through `onStale`.
 */
export function PhotoStudioPlanDrawer({
  plan,
  limits,
  csrfToken,
  onClose,
  onSaved,
  onStale,
}: {
  readonly plan: Plan | null;
  readonly limits: PhotoStudioLimits;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: (planCode: string, next: PlanEntitlement) => void;
  readonly onStale: () => Promise<void>;
}) {
  const t = useTranslations('memberships');
  const labels = useDrawerLabels(t('plan.save'));
  const { write, pending } = useMembershipWrite(csrfToken);
  const current = plan === null ? null : photoStudioOf(plan);
  const [start, setStart] = useState<PhotoStudioForm>(photoFormOf(null));
  const [form, setForm] = useState<PhotoStudioForm>(start);
  const [countError, setCountError] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const alertRef = useRef<HTMLDivElement>(null);
  const code = plan?.code ?? null;

  useEffect(() => {
    if (failures > 0) alertRef.current?.focus();
  }, [failures]);

  useEffect(() => {
    if (code === null) return;
    const begin = photoFormOf(current?.value ?? null);
    setStart(begin);
    setForm(begin);
    setCountError(false);
    setProblem(null);
  }, [code]);

  async function save() {
    if (plan === null) return;
    const value = photoValueOf(form, limits);
    setCountError(value === null);
    if (value === null) return;
    setProblem(null);
    const outcome = await write<PlanEntitlement>(planEntitlementPath(plan.code, PHOTO_STUDIO_KEY), {
      expectedVersion: current?.version ?? 0,
      value,
    });
    if (outcome.kind === 'ok') {
      onSaved(plan.code, outcome.body);
      return;
    }
    if (outcome.kind === 'cancelled') return;
    setProblem(outcome.problem);
    setFailures((n) => n + 1);
    if (outcome.problem === 'stale') await onStale();
  }

  return (
    <SettingsDrawer
      open={plan !== null}
      title={t('photo.edit-title', { plan: plan?.name ?? '' })}
      description={t('photo.edit-intro')}
      onClose={onClose}
      onSubmit={() => void save()}
      pending={pending}
      dirty={!samePhotoForm(form, start)}
      labels={labels}
      notice={
        problem === null ? undefined : (
          <div ref={alertRef} tabIndex={-1} className="outline-none">
            <Banner tone="critical">{t(`error.${problem}`)}</Banner>
          </div>
        )
      }
    >
      <PhotoStudioFields
        form={form}
        countError={countError}
        limits={limits}
        disabled={pending}
        onChange={setForm}
      />
    </SettingsDrawer>
  );
}

/** Gives one seller its own photo studio until an end date, with a reason (seller page). */
export function PhotoStudioGrantDrawer({
  open,
  sellerId,
  limits,
  start,
  csrfToken,
  zone,
  onClose,
  onGranted,
  onStale,
}: {
  readonly open: boolean;
  readonly sellerId: string;
  readonly limits: PhotoStudioLimits;
  /** What the seller gets now; the form starts from it. */
  readonly start: PhotoStudioValue | null;
  readonly csrfToken: string;
  readonly zone: string;
  readonly onClose: () => void;
  readonly onGranted: () => Promise<void>;
  readonly onStale: () => Promise<void>;
}) {
  const t = useTranslations('memberships');
  const labels = useDrawerLabels(t('override.grant-save'));
  const { write, pending } = useMembershipWrite(csrfToken);
  const begin = photoFormOf(start);
  const [form, setForm] = useState<PhotoStudioForm>(begin);
  const [countError, setCountError] = useState(false);
  const [endsOn, setEndsOn] = useState('');
  const [endsError, setEndsError] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (failures > 0) alertRef.current?.focus();
  }, [failures]);

  function close() {
    setForm(begin);
    setCountError(false);
    setEndsOn('');
    setEndsError(false);
    setReason('');
    setReasonError(false);
    setProblem(null);
    onClose();
  }

  async function save() {
    const value = photoValueOf(form, limits);
    const endsAt = endsAtOf(endsOn, zone);
    const trimmed = reason.trim();
    const badReason = trimmed.length === 0 || trimmed.length > REASON_MAX;
    setCountError(value === null);
    setEndsError(endsAt === null);
    setReasonError(badReason);
    if (value === null || endsAt === null || badReason) return;
    setProblem(null);
    const outcome = await write<{ override: Override }>(OVERRIDES_PATH, {
      sellerId,
      entitlementKey: PHOTO_STUDIO_KEY,
      value,
      endsAt,
      reason: trimmed,
    });
    if (outcome.kind === 'ok') {
      setReason('');
      setEndsOn('');
      await onGranted();
      return;
    }
    if (outcome.kind === 'cancelled') return;
    setProblem(outcome.problem);
    setFailures((n) => n + 1);
    if (outcome.problem === 'override-open') await onStale();
  }

  return (
    <SettingsDrawer
      open={open}
      title={t('photo.grant-title')}
      description={t('override.grant-intro')}
      onClose={close}
      onSubmit={() => void save()}
      pending={pending}
      dirty={!samePhotoForm(form, begin) || endsOn !== '' || reason !== ''}
      labels={labels}
      notice={
        problem === null ? undefined : (
          <div ref={alertRef} tabIndex={-1} className="outline-none">
            <Banner tone="critical">{t(`error.${problem}`)}</Banner>
          </div>
        )
      }
    >
      <PhotoStudioFields
        form={form}
        countError={countError}
        limits={limits}
        disabled={pending}
        onChange={setForm}
      />
      <TextField
        name="photoEndsOn"
        type="date"
        label={t('field.ends-on')}
        help={t('field.ends-on-help')}
        value={endsOn}
        disabled={pending}
        error={endsError ? t('error.field.ends-on') : undefined}
        onChange={(event) => setEndsOn(event.target.value)}
      />
      <TextAreaField
        name="photoOverrideReason"
        label={t('field.reason')}
        help={t('field.reason-help', { max: REASON_MAX })}
        value={reason}
        disabled={pending}
        maxLength={REASON_MAX}
        error={reasonError ? t('error.field.reason', { max: REASON_MAX }) : undefined}
        onChange={(event) => setReason(event.target.value)}
      />
    </SettingsDrawer>
  );
}
