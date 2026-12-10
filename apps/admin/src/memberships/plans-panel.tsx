'use client';

import {
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  EmptyState,
  SettingsPage,
  SettingsSection,
  toast,
} from '@mondapac/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { EndOverrideDialog } from './end-override-dialog.tsx';
import { usdOf } from './form.ts';
import {
  PhotoStudioPlanDrawer,
  PhotoStudioPlansSection,
  usePhotoSummary,
} from './photo-studio.tsx';
import { PlanDrawer } from './plan-drawer.tsx';
import {
  ASSISTANT_FEATURES,
  ASSISTANT_KEY,
  assistantOf,
  DEFAULT_PHOTO_STUDIO_LIMITS,
  OVERRIDES_PATH,
  PHOTO_STUDIO_KEY,
  PLANS_PATH,
  type AssistantValue,
  type Override,
  type Overrides,
  type PhotoStudioValue,
  type Plan,
  type PlanEntitlement,
  type Plans,
} from './types.ts';
import { AssistantBadge, useValueSummary } from './value-cells.tsx';

/** The overrides of the keys this page knows, the soonest to end first (as the API sends them). */
const knownOverrides = (list: Overrides): readonly Override[] =>
  list.overrides.filter(
    (o) => o.entitlementKey === ASSISTANT_KEY || o.entitlementKey === PHOTO_STUDIO_KEY,
  );

async function read<T>(path: string): Promise<T | null> {
  const fresh = await callApi<T>('GET', path);
  if (fresh.ok) return fresh.body;
  if (fresh.failure.status === 401) window.location.assign('/session-ended');
  return null;
}

/**
 * Settings › Membership plans (membership M1): what each seller plan gives for the seller
 * assistant, and the overrides that are open now across the Market. A seller's own plan and a new
 * override are set on the seller's page. Without the manage key the page is read-only. The plans
 * themselves are fixed in code (Starter, Pro, Business); only what they give is edited here.
 */
export function MembershipPlansPanel({
  initialPlans,
  initialOverrides,
  canManage,
  csrfToken,
  zone,
}: {
  readonly initialPlans: Plans;
  /** null when the open overrides could not be read; the plans still show. */
  readonly initialOverrides: Overrides | null;
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('memberships');
  const format = useFormatter();
  const locale = useLocale();
  const summary = useValueSummary();
  const photoSummary = usePhotoSummary();
  const [plans, setPlans] = useState(initialPlans);
  const [overrides, setOverrides] = useState(initialOverrides);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [editingPhoto, setEditingPhoto] = useState<Plan | null>(null);
  const [ending, setEnding] = useState<Override | null>(null);

  async function rereadPlans() {
    const fresh = await read<Plans>(PLANS_PATH);
    if (fresh === null) return;
    setPlans(fresh);
    setEditing((open) =>
      open === null ? null : (fresh.plans.find((p) => p.code === open.code) ?? null),
    );
    setEditingPhoto((open) =>
      open === null ? null : (fresh.plans.find((p) => p.code === open.code) ?? null),
    );
  }

  /** Puts a saved entitlement of a plan in place of the one shown. */
  function adopt(code: string, next: PlanEntitlement) {
    setPlans((current) => ({
      ...current,
      plans: current.plans.map((p) =>
        p.code === code
          ? {
              ...p,
              entitlements: p.entitlements.some((e) => e.entitlementKey === next.entitlementKey)
                ? p.entitlements.map((e) => (e.entitlementKey === next.entitlementKey ? next : e))
                : [...p.entitlements, next],
            }
          : p,
      ),
    }));
  }

  /** What an override gives, in the words of its key. */
  const gives = (row: Override): string =>
    row.entitlementKey === PHOTO_STUDIO_KEY
      ? photoSummary(row.value as PhotoStudioValue | null)
      : summary(row.value as AssistantValue | null);

  async function rereadOverrides() {
    const fresh = await read<Overrides>(OVERRIDES_PATH);
    if (fresh !== null) setOverrides(fresh);
  }

  const columns = ['plan', 'assistant', 'messages', 'files', 'rows', 'cap', 'features'] as const;

  return (
    <SettingsPage title={t('title')}>
      <SettingsSection
        title={t('plans.section')}
        description={canManage ? t('plans.intro') : t('read-only')}
      >
        <div className="relative overflow-x-auto">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('plans.section')}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                {columns.map((col) => (
                  <th key={col} scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                    {t(`plans.col.${col}`)}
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
              {plans.plans.map((plan) => {
                const value = assistantOf(plan)?.value ?? null;
                const on = value !== null && value.enabled;
                const dash = (text: string) => (on ? text : '-');
                const features = on
                  ? ASSISTANT_FEATURES.filter((f) => value.features.includes(f))
                      .map((f) => t(`feature.${f}`))
                      .join(', ') || t('value.no-features')
                  : '-';
                return (
                  <tr key={plan.code} className={CARD_TABLE.row}>
                    <td className={`${CARD_TABLE.cell} min-w-0`}>
                      <span className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
                        <span className="font-medium">{plan.name}</span>
                        {plan.isDefault ? <Badge tone="info">{t('plans.default')}</Badge> : null}
                      </span>
                    </td>
                    <td className={CARD_TABLE.corner}>
                      <AssistantBadge value={value} />
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('plans.col.messages')}>
                      {dash(format.number(value?.messagesPerMonth ?? 0))}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('plans.col.files')}>
                      {dash(format.number(value?.filesPerMonth ?? 0))}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('plans.col.rows')}>
                      {dash(format.number(value?.rowsPerFile ?? 0))}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('plans.col.cap')}>
                      <span dir="ltr">
                        {dash(t('value.usd', { amount: usdOf(value?.dailySpendCapMicroUsd ?? 0) }))}
                      </span>
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('plans.col.features')}>
                      {features}
                    </td>
                    {canManage ? (
                      <td className={`${CARD_TABLE.actions} whitespace-nowrap lg:w-auto!`}>
                        <Button
                          variant="secondary"
                          aria-label={t('plans.edit-label', { plan: plan.name })}
                          onClick={() => setEditing(plan)}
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
      <PhotoStudioPlansSection plans={plans.plans} canManage={canManage} onEdit={setEditingPhoto} />
      <SettingsSection title={t('overrides.section')} description={t('overrides.intro')}>
        {overrides === null ? (
          <div className="p-5">
            <Banner tone="critical">{t('overrides.unavailable')}</Banner>
          </div>
        ) : knownOverrides(overrides).length === 0 ? (
          <div className="p-5">
            <EmptyState icon="users" size="compact" title={t('overrides.empty')} />
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('overrides.section')}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  {(['seller', 'for', 'gives', 'ends', 'reason'] as const).map((col) => (
                    <th key={col} scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                      {t(`overrides.col.${col}`)}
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
                {knownOverrides(overrides).map((row) => (
                  <tr key={row.id} className={CARD_TABLE.row}>
                    <td className={`${CARD_TABLE.cell} min-w-0`}>
                      <a
                        className="font-medium wrap-anywhere text-link underline"
                        href={`/sellers/${row.sellerId}`}
                      >
                        {row.storeName ?? t('unnamed-seller')}
                      </a>
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('overrides.col.for')}>
                      {t(
                        row.entitlementKey === PHOTO_STUDIO_KEY
                          ? 'overrides.photo'
                          : 'overrides.assistant',
                      )}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('overrides.col.gives')}>
                      {gives(row)}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('overrides.col.ends')}>
                      {formatInstantInZone(row.endsAt, locale, zone)}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('overrides.col.reason')}>
                      <span className="wrap-anywhere">{row.reason}</span>
                    </td>
                    {canManage ? (
                      <td className={`${CARD_TABLE.actions} whitespace-nowrap lg:w-auto!`}>
                        <Button
                          variant="destructive"
                          aria-label={t('override.end-label', {
                            seller: row.storeName ?? t('unnamed-seller'),
                          })}
                          onClick={() => setEnding(row)}
                        >
                          {t('override.end')}
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingsSection>
      {canManage ? (
        <>
          <PlanDrawer
            plan={editing}
            limits={plans.assistantLimits}
            csrfToken={csrfToken}
            onClose={() => setEditing(null)}
            onSaved={(code, next) => {
              adopt(code, next);
              setEditing(null);
              toast.success(t('plan.saved'));
            }}
            onStale={rereadPlans}
          />
          <PhotoStudioPlanDrawer
            plan={editingPhoto}
            limits={plans.photoStudioLimits ?? DEFAULT_PHOTO_STUDIO_LIMITS}
            csrfToken={csrfToken}
            onClose={() => setEditingPhoto(null)}
            onSaved={(code, next) => {
              adopt(code, next);
              setEditingPhoto(null);
              toast.success(t('plan.saved'));
            }}
            onStale={rereadPlans}
          />
          <EndOverrideDialog
            override={ending}
            csrfToken={csrfToken}
            onClose={() => setEnding(null)}
            onEnded={(ended) => {
              setOverrides((list) =>
                list === null
                  ? list
                  : { overrides: list.overrides.filter((o) => o.id !== ended.id) },
              );
              setEnding(null);
              toast.success(t('override.ended'));
            }}
            onStale={async () => {
              await rereadOverrides();
            }}
          />
        </>
      ) : null}
    </SettingsPage>
  );
}
