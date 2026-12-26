'use client';

import { Badge, Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { listText } from '../../shared/intl.ts';
import type { ConditionTree, Library, Offer, PlanConflict, VersionChange } from './types.ts';
import type { PieceText } from './use-piece-text.ts';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What changes from one version to the next, with each side in words and whom it is good for. */
export function ChangeList({
  changes,
  library,
  text,
}: {
  readonly changes: readonly VersionChange[];
  readonly library: Library;
  readonly text: PieceText;
}) {
  const locale = useLocale();
  const t = useTranslations('memberships.builder');

  function labelOf({ part, key, before, after }: VersionChange): string {
    switch (part) {
      case 'presentation':
        return t(`change.${key}` as 'change.names');
      case 'benefits':
        return library.benefits.find((piece) => piece.key === key)?.label ?? key ?? part;
      case 'lifeCycle':
        return key === 'reminderDays' ? t('life.reminders') : t(`life.${key}` as 'life.lengthDays');
      case 'offers': {
        const offer = (after ?? before) as Offer | null;
        return offer === null ? part : text.offerKind(offer.kind);
      }
      default:
        return t(`change.${part}` as 'change.audience');
    }
  }

  function sideOf({ part, key }: VersionChange, value: unknown): string {
    switch (part) {
      case 'presentation':
        if (value === null) return t('none');
        if (isRecord(value)) return Object.values(value).map(String).join(' / ') || t('none');
        return key === 'visibility'
          ? t(value === 'public' ? 'on' : 'off')
          : text.option(typeof value === 'string' ? value : JSON.stringify(value));
      case 'benefits':
        return value === null
          ? t('change.not-in-plan')
          : text.benefitText({ key: key ?? '', value });
      case 'lifeCycle':
        if (Array.isArray(value)) return listText(value.map(String), locale) || t('none');
        return value === null ? t('life.no-end') : t('unit.days', { count: Number(value) });
      case 'offers':
        return value === null ? t('change.not-in-plan') : text.offerText(value as Offer);
      default:
        return (value === null ? null : text.treeText(value as ConditionTree)) ?? t('none');
    }
  }

  if (changes.length === 0) return <p className="m-0 text-sm text-fg-muted">{t('change.empty')}</p>;
  return (
    <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-lg border border-line p-0">
      {changes.map((change) => (
        <li
          key={`${change.part}:${change.key ?? ''}`}
          className="flex min-w-0 flex-col gap-1 px-3 py-2.5 text-sm"
        >
          <span className="flex flex-wrap items-center gap-2 font-medium text-fg">
            {labelOf(change)}
            {change.better && !change.worse ? (
              <Badge tone="success">{t('change.better')}</Badge>
            ) : null}
            {change.worse ? <Badge tone="attention">{t('change.worse')}</Badge> : null}
          </span>
          <span className="wrap-anywhere text-fg-muted">
            {t.rich('change.from-to', {
              before: sideOf(change, change.before),
              after: sideOf(change, change.after),
              b: (chunks) => <span className="text-fg">{chunks}</span>,
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Why the plans cannot go live, and what is only worth a look. */
export function ConflictBanners({
  conflicts,
  plans,
}: {
  readonly conflicts: readonly PlanConflict[];
  readonly plans: readonly { readonly id: string; readonly name: string }[];
}) {
  const t = useTranslations('memberships.builder.conflict');
  const nameOf = (id: string | null | undefined) =>
    plans.find((plan) => plan.id === id)?.name ?? t('a-plan');
  const lines = (blocking: boolean) => [
    // Several places of one plan with one fault read as one line.
    ...new Set(
      conflicts
        .filter((conflict) => conflict.blocking === blocking)
        .map(({ code, planId, otherPlanId }) =>
          t.has(code as 'unreachable')
            ? t(code as 'unreachable', { plan: nameOf(planId), other: nameOf(otherPlanId) })
            : t('other', { plan: nameOf(planId) }),
        ),
    ),
  ];
  const block = (tone: 'critical' | 'attention', title: string, items: readonly string[]) =>
    items.length === 0 ? null : (
      <Banner tone={tone}>
        <p className="m-0 font-medium">{title}</p>
        <ul className="mt-1 mb-0 list-disc ps-5">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </Banner>
    );
  return (
    <>
      {block('critical', t('blocking'), lines(true))}
      {block('attention', t('warnings'), lines(false))}
    </>
  );
}
