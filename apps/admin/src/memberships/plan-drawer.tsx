'use client';

import { Banner, SettingsDrawer } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useDrawerLabels } from '../settings/drawer-labels.ts';
import { AssistantFields } from './assistant-fields.tsx';
import {
  assistantFormOf,
  assistantValueOf,
  sameForm,
  type AssistantForm,
  type AssistantFormErrors,
} from './form.ts';
import {
  assistantOf,
  planEntitlementPath,
  type AssistantLimits,
  type Plan,
  type PlanEntitlement,
} from './types.ts';
import { useMembershipWrite } from './use-write.ts';

/**
 * What one plan gives for the assistant. The whole value is sent with the version shown, so a
 * stale save answers 409, the plans are read again through `onStale` and the admin saves again
 * (what was typed stays). The protected manage key asks a fresh two-step code in place.
 */
export function PlanDrawer({
  plan,
  limits,
  csrfToken,
  onClose,
  onSaved,
  onStale,
}: {
  /** The plan being edited; null keeps the drawer closed. */
  readonly plan: Plan | null;
  readonly limits: AssistantLimits;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: (planCode: string, next: PlanEntitlement) => void;
  readonly onStale: () => Promise<void>;
}) {
  const t = useTranslations('memberships');
  const labels = useDrawerLabels(t('plan.save'));
  const { write, pending } = useMembershipWrite(csrfToken);
  const current = plan === null ? null : assistantOf(plan);
  const [start, setStart] = useState<AssistantForm>(assistantFormOf(null));
  const [form, setForm] = useState<AssistantForm>(start);
  const [errors, setErrors] = useState<AssistantFormErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const alertRef = useRef<HTMLDivElement>(null);
  const code = plan?.code ?? null;

  useEffect(() => {
    if (failures > 0) alertRef.current?.focus();
  }, [failures]);

  // Each opening starts from the plan's value; a re-read after a stale save keeps what was typed.
  useEffect(() => {
    if (code === null) return;
    const begin = assistantFormOf(current?.value ?? null);
    setStart(begin);
    setForm(begin);
    setErrors({});
    setProblem(null);
  }, [code]);

  async function save() {
    if (plan === null) return;
    const checked = assistantValueOf(form, limits);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    setProblem(null);
    const outcome = await write<PlanEntitlement>(planEntitlementPath(plan.code), {
      expectedVersion: current?.version ?? 0,
      value: checked.value,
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
      title={t('plan.edit-title', { plan: plan?.name ?? '' })}
      description={t('plan.edit-intro')}
      onClose={onClose}
      onSubmit={() => void save()}
      pending={pending}
      dirty={!sameForm(form, start)}
      labels={labels}
      notice={
        problem === null ? undefined : (
          <div ref={alertRef} tabIndex={-1} className="outline-none">
            <Banner tone="critical">{t(`error.${problem}`)}</Banner>
          </div>
        )
      }
    >
      <AssistantFields
        form={form}
        errors={errors}
        limits={limits}
        disabled={pending}
        onChange={setForm}
      />
    </SettingsDrawer>
  );
}
