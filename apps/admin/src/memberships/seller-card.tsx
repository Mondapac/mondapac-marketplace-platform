'use client';

import {
  ActionRow,
  Badge,
  Banner,
  Button,
  Card,
  DataList,
  Dialog,
  Select,
  SettingsDrawer,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { useDrawerLabels } from '../settings/drawer-labels.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { AssistantFields } from './assistant-fields.tsx';
import { EndOverrideDialog } from './end-override-dialog.tsx';
import { CutoutModeBadge, PhotoStudioGrantDrawer } from './photo-studio.tsx';
import {
  assistantFormOf,
  assistantValueOf,
  endsAtOf,
  sameForm,
  type AssistantForm,
  type AssistantFormErrors,
} from './form.ts';
import {
  ASSISTANT_KEY,
  DEFAULT_PHOTO_STUDIO_LIMITS,
  OVERRIDES_PATH,
  PHOTO_STUDIO_KEY,
  sellerMembershipPath,
  sellerPlanPath,
  type AssistantLimits,
  type AssistantValue,
  type Override,
  type PhotoStudioLimits,
  type SellerMembership,
} from './types.ts';
import { useMembershipWrite } from './use-write.ts';
import { AssistantBadge, useValueSummary } from './value-cells.tsx';

export const PLAN_CODES = ['starter', 'pro', 'business'] as const;
const REASON_MAX = 500;

type Open = 'plan' | 'grant' | 'grant-photo' | null;

/**
 * A seller's membership on the seller page: its plan, what it gets from the assistant now (from
 * the plan, or from an open override until its end), and, with the manage key, change the plan,
 * grant an override (a pilot seller, assisted onboarding) or end the open one early. The server
 * decides every rule; the card adopts its answers.
 */
export function MembershipCard({
  sellerId,
  initial,
  limits,
  photoStudioLimits,
  canManage,
  csrfToken,
  zone,
}: {
  readonly sellerId: string;
  readonly initial: SellerMembership;
  readonly limits: AssistantLimits;
  /** The photo studio form's limits; absent: the API's 100,000 photos a month. */
  readonly photoStudioLimits?: PhotoStudioLimits;
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('memberships');
  const locale = useLocale();
  const summary = useValueSummary();
  const [membership, setMembership] = useState(initial);
  const [open, setOpen] = useState<Open>(null);
  const [ending, setEnding] = useState<Override | null>(null);
  const grant = membership.entitlements.assistantSeller;
  const openOverride =
    membership.openOverrides.find((o) => o.entitlementKey === ASSISTANT_KEY) ?? null;
  const photo = membership.entitlements.photoStudio ?? null;
  const openPhotoOverride =
    membership.openOverrides.find((o) => o.entitlementKey === PHOTO_STUDIO_KEY) ?? null;

  async function reread() {
    const fresh = await callApi<SellerMembership>('GET', sellerMembershipPath(sellerId));
    if (fresh.ok) setMembership(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
  }

  const rows = [
    { label: t('seller.plan'), value: t(`plan-name.${membership.plan}`) },
    {
      label: t('seller.assistant'),
      value: (
        <span className="flex flex-wrap items-center gap-2">
          <AssistantBadge value={grant?.value ?? null} />
          {grant?.source === 'override' ? (
            <Badge tone="attention">
              {t('seller.from-override', {
                when: formatInstantInZone(grant.endsAt, locale, zone),
              })}
            </Badge>
          ) : null}
        </span>
      ),
    },
    { label: t('seller.gives'), value: summary(grant?.value ?? null) },
    {
      label: t('seller.photo'),
      value: (
        <span className="flex flex-wrap items-center gap-2">
          <CutoutModeBadge value={photo?.value ?? null} />
          {photo === null || photo.value.cutoutMode === 'off' ? null : (
            <span>{t('photo.value.count', { count: photo.value.cutoutsPerMonth })}</span>
          )}
          {photo?.source === 'override' ? (
            <Badge tone="attention">
              {t('seller.from-override', {
                when: formatInstantInZone(photo.endsAt, locale, zone),
              })}
            </Badge>
          ) : null}
        </span>
      ),
    },
    ...(membership.planReason === null
      ? []
      : [
          {
            label: t('seller.plan-changed'),
            value: t('seller.plan-changed-value', {
              when: formatInstantInZone(membership.planChangedAt, locale, zone),
              reason: membership.planReason,
            }),
          },
        ]),
  ];

  return (
    <Card title={t('seller.title')}>
      <div className="flex flex-col gap-4">
        <DataList missing="-" rows={rows} />
        {openOverride === null ? null : (
          <Banner tone="attention">
            {t('seller.override-open', {
              when: formatInstantInZone(openOverride.endsAt, locale, zone),
              reason: openOverride.reason,
            })}
          </Banner>
        )}
        {openPhotoOverride === null ? null : (
          <Banner tone="attention">
            {t('seller.photo-override-open', {
              when: formatInstantInZone(openPhotoOverride.endsAt, locale, zone),
              reason: openPhotoOverride.reason,
            })}
          </Banner>
        )}
        {canManage ? (
          <ActionRow>
            <Button variant="secondary" className="min-h-12" onClick={() => setOpen('plan')}>
              {t('seller.change-plan')}
            </Button>
            {openOverride === null ? (
              <Button variant="secondary" className="min-h-12" onClick={() => setOpen('grant')}>
                {t('seller.grant')}
              </Button>
            ) : (
              <Button
                variant="destructive"
                className="min-h-12"
                onClick={() => setEnding(openOverride)}
              >
                {t('seller.end-assistant')}
              </Button>
            )}
            {openPhotoOverride === null ? (
              <Button
                variant="secondary"
                className="min-h-12"
                onClick={() => setOpen('grant-photo')}
              >
                {t('seller.grant-photo')}
              </Button>
            ) : (
              <Button
                variant="destructive"
                className="min-h-12"
                onClick={() => setEnding(openPhotoOverride)}
              >
                {t('seller.end-photo')}
              </Button>
            )}
          </ActionRow>
        ) : (
          <p className="text-sm text-fg-muted">{t('read-only-seller')}</p>
        )}
      </div>
      {canManage ? (
        <>
          <PlanDialog
            open={open === 'plan'}
            sellerId={sellerId}
            membership={membership}
            csrfToken={csrfToken}
            onClose={() => setOpen(null)}
            onSaved={(next) => {
              setMembership(next);
              setOpen(null);
              toast.success(t('seller.plan-saved'));
            }}
            onStale={reread}
          />
          <GrantDrawer
            open={open === 'grant'}
            sellerId={sellerId}
            limits={limits}
            start={grant?.value ?? null}
            csrfToken={csrfToken}
            zone={zone}
            onClose={() => setOpen(null)}
            onGranted={async () => {
              setOpen(null);
              toast.success(t('override.granted'));
              await reread();
            }}
            onStale={reread}
          />
          <PhotoStudioGrantDrawer
            open={open === 'grant-photo'}
            sellerId={sellerId}
            limits={photoStudioLimits ?? DEFAULT_PHOTO_STUDIO_LIMITS}
            start={photo?.value ?? null}
            csrfToken={csrfToken}
            zone={zone}
            onClose={() => setOpen(null)}
            onGranted={async () => {
              setOpen(null);
              toast.success(t('override.granted'));
              await reread();
            }}
            onStale={reread}
          />
          <EndOverrideDialog
            override={ending}
            csrfToken={csrfToken}
            onClose={() => setEnding(null)}
            onEnded={() => {
              setEnding(null);
              toast.success(t('override.ended'));
              void reread();
            }}
            onStale={reread}
          />
        </>
      ) : null}
    </Card>
  );
}

function PlanDialog({
  open,
  sellerId,
  membership,
  csrfToken,
  onClose,
  onSaved,
  onStale,
}: {
  readonly open: boolean;
  readonly sellerId: string;
  readonly membership: SellerMembership;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: (next: SellerMembership) => void;
  readonly onStale: () => Promise<void>;
}) {
  const t = useTranslations('memberships');
  const { write, pending } = useMembershipWrite(csrfToken);
  const [plan, setPlan] = useState<string>(membership.plan);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function close() {
    setPlan(membership.plan);
    setReason('');
    setReasonError(false);
    setProblem(null);
    onClose();
  }

  async function save() {
    const trimmed = reason.trim();
    if (trimmed.length === 0 || trimmed.length > REASON_MAX) {
      setReasonError(true);
      return;
    }
    setReasonError(false);
    setProblem(null);
    if (plan === membership.plan) {
      setProblem('same-plan');
      return;
    }
    const outcome = await write<SellerMembership>(sellerPlanPath(sellerId), {
      plan,
      expectedVersion: membership.planVersion,
      reason: trimmed,
    });
    if (outcome.kind === 'ok') {
      setReason('');
      onSaved(outcome.body);
      return;
    }
    if (outcome.kind === 'cancelled') return;
    setProblem(outcome.problem);
    if (outcome.problem === 'stale') await onStale();
  }

  return (
    <Dialog
      open={open}
      title={t('seller.change-plan-title')}
      onClose={close}
      actions={
        <>
          <Button variant="secondary" className="min-h-12" onClick={close} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button className="min-h-12" onClick={() => void save()} loading={pending}>
            {t('seller.change-plan-yes')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
        <Select
          label={t('seller.plan')}
          value={plan}
          disabled={pending}
          options={PLAN_CODES.map((code) => ({ value: code, label: t(`plan-name.${code}`) }))}
          onChange={(event) => setPlan(event.target.value)}
        />
        <TextAreaField
          name="reason"
          label={t('field.reason')}
          help={t('field.reason-help', { max: REASON_MAX })}
          value={reason}
          disabled={pending}
          maxLength={REASON_MAX}
          error={reasonError ? t('error.field.reason', { max: REASON_MAX }) : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
    </Dialog>
  );
}

function GrantDrawer({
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
  readonly limits: AssistantLimits;
  /** What the seller gets now; the form starts from it. */
  readonly start: AssistantValue | null;
  readonly csrfToken: string;
  readonly zone: string;
  readonly onClose: () => void;
  readonly onGranted: () => Promise<void>;
  readonly onStale: () => Promise<void>;
}) {
  const t = useTranslations('memberships');
  const labels = useDrawerLabels(t('override.grant-save'));
  const { write, pending } = useMembershipWrite(csrfToken);
  const begin: AssistantForm = assistantFormOf(start);
  const [form, setForm] = useState<AssistantForm>(begin);
  const [errors, setErrors] = useState<AssistantFormErrors>({});
  const [endsOn, setEndsOn] = useState('');
  const [endsError, setEndsError] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function close() {
    setForm(begin);
    setErrors({});
    setEndsOn('');
    setEndsError(false);
    setReason('');
    setReasonError(false);
    setProblem(null);
    onClose();
  }

  async function save() {
    const checked = assistantValueOf(form, limits);
    const endsAt = endsAtOf(endsOn, zone);
    const trimmed = reason.trim();
    const badReason = trimmed.length === 0 || trimmed.length > REASON_MAX;
    setErrors(checked.ok ? {} : checked.errors);
    setEndsError(endsAt === null);
    setReasonError(badReason);
    if (!checked.ok || endsAt === null || badReason) return;
    setProblem(null);
    const outcome = await write<{ override: Override }>(OVERRIDES_PATH, {
      sellerId,
      entitlementKey: ASSISTANT_KEY,
      value: checked.value,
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
    if (outcome.problem === 'override-open') await onStale();
  }

  return (
    <SettingsDrawer
      open={open}
      title={t('override.grant-title')}
      description={t('override.grant-intro')}
      onClose={close}
      onSubmit={() => void save()}
      pending={pending}
      dirty={!sameForm(form, begin) || endsOn !== '' || reason !== ''}
      labels={labels}
      notice={
        problem === null ? undefined : <Banner tone="critical">{t(`error.${problem}`)}</Banner>
      }
    >
      <AssistantFields
        form={form}
        errors={errors}
        limits={limits}
        disabled={pending}
        onChange={setForm}
      />
      <TextField
        name="endsOn"
        type="date"
        label={t('field.ends-on')}
        help={t('field.ends-on-help')}
        value={endsOn}
        disabled={pending}
        error={endsError ? t('error.field.ends-on') : undefined}
        onChange={(event) => setEndsOn(event.target.value)}
      />
      <TextAreaField
        name="overrideReason"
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
