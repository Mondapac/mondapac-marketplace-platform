'use client';

import { Button, CARD_TABLE, EmptyState, PageHeader } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { listText } from '../../shared/intl.ts';
import { NewPlanDialog, NewProgramDialog } from './create-dialogs.tsx';
import { PlanBadges } from './plan-parts.tsx';
import { ProgramStatusBadge } from './program-status.tsx';
import { byRank, planHref, programHref, type ProgramSummary } from './types.ts';

interface ListProps {
  readonly programs: readonly ProgramSummary[];
  readonly canEdit: boolean;
  readonly csrfToken: string;
}

/** Every program of the Market. A Market has a handful, never more than the API's 50. */
export function ProgramsList({ programs, canEdit, csrfToken }: ListProps) {
  const locale = useLocale();
  const t = useTranslations('memberships.builder');
  const [adding, setAdding] = useState(false);
  const add = canEdit ? <Button onClick={() => setAdding(true)}>{t('new.program')}</Button> : null;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('programs')} actions={programs.length === 0 ? null : add} />
      {programs.length === 0 ? (
        <EmptyState icon="star" title={t('programs-empty')} action={add} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('programs')}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                {[t('col.program'), t('col.for'), t('plans'), t('col.status')].map((label) => (
                  <th key={label} scope="col" className="px-4 py-3 text-start font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={CARD_TABLE.body}>
              {programs.map((program) => (
                <tr key={program.id} className={CARD_TABLE.row}>
                  <td className={CARD_TABLE.cell}>
                    <a className="font-medium text-link underline" href={programHref(program.id)}>
                      <bdi>{program.name}</bdi>
                    </a>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('col.for')}>
                    <span>{t(`audience-name.${program.audience}`)}</span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('plans')}>
                    <span className="wrap-anywhere">
                      {listText(
                        byRank(program.plans).map((plan) => plan.name),
                        locale,
                      ) || t('none')}
                    </span>
                  </td>
                  <td className={CARD_TABLE.corner}>
                    <ProgramStatusBadge status={program.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding ? <NewProgramDialog csrfToken={csrfToken} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/** Every plan, under its program. */
export function PlansList({
  programs,
  canEdit,
  csrfToken,
  nameMax,
}: ListProps & { readonly nameMax: number }) {
  const t = useTranslations('memberships.builder');
  const [adding, setAdding] = useState<ProgramSummary | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('plans')} />
      {programs.length === 0 ? <EmptyState icon="star" title={t('programs-empty')} /> : null}
      {programs.map((program) => (
        <section
          key={program.id}
          aria-labelledby={`program-${program.id}`}
          className="flex flex-col gap-3"
        >
          <div className="flex min-h-8 flex-wrap items-center gap-2">
            <h2 id={`program-${program.id}`} className="m-0 text-base font-semibold text-fg">
              <a className="text-link underline" href={programHref(program.id)}>
                <bdi>{program.name}</bdi>
              </a>
            </h2>
            <ProgramStatusBadge status={program.status} />
            {canEdit && program.status !== 'retired' ? (
              <Button
                className="ms-auto"
                variant="secondary"
                size="sm"
                aria-label={t('add-plan-to', { program: program.name })}
                onClick={() => setAdding(program)}
              >
                {t('add-plan')}
              </Button>
            ) : null}
          </div>
          <div className="overflow-x-auto rounded-lg border border-line bg-surface">
            {program.plans.length === 0 ? (
              <EmptyState size="compact" icon="star" title={t('plans-empty')} />
            ) : (
              <table className={CARD_TABLE.table}>
                <caption className="sr-only">
                  <bdi>{program.name}</bdi>
                </caption>
                <thead className={CARD_TABLE.head}>
                  <tr>
                    {[t('plan'), t('col.rank'), t('col.live')].map((label) => (
                      <th
                        key={label}
                        scope="col"
                        className="w-1/3 px-4 py-3 text-start font-medium"
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className={CARD_TABLE.body}>
                  {byRank(program.plans).map((plan) => (
                    <tr key={plan.id} className={CARD_TABLE.row}>
                      <td className={CARD_TABLE.cell}>
                        <span className="flex flex-wrap items-center gap-2">
                          <a
                            className="font-medium text-link underline"
                            href={planHref(program.id, plan.id)}
                          >
                            <bdi>{plan.name}</bdi>
                          </a>
                          <PlanBadges plan={plan} />
                        </span>
                      </td>
                      <td className={CARD_TABLE.labelled} data-label={t('col.rank')}>
                        <span>{plan.rank}</span>
                      </td>
                      <td className={CARD_TABLE.labelled} data-label={t('col.live')}>
                        <span>
                          {plan.liveNumber === null
                            ? t('not-live')
                            : t('version', { number: plan.liveNumber })}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      ))}
      {adding === null ? null : (
        <NewPlanDialog
          program={adding}
          nameMax={nameMax}
          csrfToken={csrfToken}
          onClose={() => setAdding(null)}
        />
      )}
    </div>
  );
}
