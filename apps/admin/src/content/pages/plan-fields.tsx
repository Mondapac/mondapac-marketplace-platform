'use client';

import { Banner, Button, CheckboxRow, IconButton, Select, Spinner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { moved } from './module-schema.ts';
import type { PlanProgram, PlanProgramsState } from './plan-programs.ts';

// The fields of the plan modules (membership plan section 13): which program, which of its plans
// and in what order, the recommended one, and the rows of the comparison. They name things of the
// plan builder; prices, rates and benefits are never typed on a page.

export type PlanFieldKind = 'program' | 'plans' | 'featured-plan' | 'benefit-rows';

type Draft = Readonly<Record<string, unknown>>;

const ids = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The settings that name parts of a program: they go when the program changes. */
const OF_THE_PROGRAM = ['planIds', 'featuredPlanId', 'rows'] as const;

const PROBLEMS = new Set(['not-found', 'needs-buyer-program', 'unavailable', 'required']);

export function PlanField({
  kind,
  buyersOnly,
  draft,
  code,
  programs,
  onChange,
}: {
  readonly kind: PlanFieldKind;
  /** My membership: only a buyer program has a buyer's own level to show. */
  readonly buyersOnly: boolean;
  readonly draft: Draft;
  /** The API's refusal of this setting, as a code. */
  readonly code: string | undefined;
  readonly programs: PlanProgramsState;
  readonly onChange: (next: Record<string, unknown>) => void;
}) {
  const t = useTranslations('content.pages.editor.plans');
  const error = code === undefined ? undefined : t(`error-${PROBLEMS.has(code) ? code : 'other'}`);
  const set = (key: string, value: unknown) => onChange({ ...draft, [key]: value });

  if (programs.state !== 'ready') {
    // The program field stands for all of them while the programs are read.
    if (kind !== 'program') return null;
    return programs.state === 'loading' ? (
      <p role="status" className="flex items-center gap-2 text-sm text-fg-muted">
        <Spinner /> {t('loading')}
      </p>
    ) : (
      <Banner tone="critical">
        <p>{t('failed')}</p>
        <Button variant="secondary" onClick={programs.retry}>
          {t('retry')}
        </Button>
      </Banner>
    );
  }

  const chosen = text(draft.programId);
  const program = programs.programs.find((entry) => entry.id === chosen);
  if (kind === 'program') {
    const offered = programs.programs.filter(
      (entry) => !buyersOnly || entry.audience === 'buyer' || entry.id === chosen,
    );
    return (
      <Select
        label={t('program')}
        value={chosen}
        options={[
          { value: '', label: t('program-choose') },
          ...(chosen !== '' && program === undefined
            ? [{ value: chosen, label: t('program-gone') }]
            : []),
          ...offered.map((entry) => ({ value: entry.id, label: programLabel(entry, t) })),
        ]}
        error={error}
        help={
          offered.length === 0
            ? t(buyersOnly ? 'program-none-buyer' : 'program-none')
            : program?.status === 'off'
              ? t('program-off-help')
              : t('program-help')
        }
        onChange={(event) =>
          onChange({
            ...Object.fromEntries(
              Object.entries(draft).filter(
                ([key]) => !(OF_THE_PROGRAM as readonly string[]).includes(key),
              ),
            ),
            programId: event.target.value,
          })
        }
      />
    );
  }
  if (program === undefined) return null;
  const shown = ids(draft.planIds);
  if (kind === 'plans') {
    return (
      <PlansField
        program={program}
        chosen={shown}
        error={error}
        onChange={(planIds) => {
          const featured = text(draft.featuredPlanId);
          const keep = planIds.length === 0 || planIds.includes(featured);
          onChange({ ...draft, planIds, ...(keep ? {} : { featuredPlanId: '' }) });
        }}
      />
    );
  }
  if (kind === 'featured-plan') {
    const plans = program.plans.filter((plan) => shown.length === 0 || shown.includes(plan.id));
    const featured = text(draft.featuredPlanId);
    return (
      <Select
        label={t('featured')}
        value={featured}
        options={[
          { value: '', label: t('featured-none') },
          ...(featured !== '' && !plans.some((plan) => plan.id === featured)
            ? [{ value: featured, label: t('plan-gone') }]
            : []),
          ...plans.map((plan) => ({ value: plan.id, label: plan.name })),
        ]}
        error={error}
        help={t('featured-help')}
        onChange={(event) => set('featuredPlanId', event.target.value)}
      />
    );
  }
  return (
    <RowsField
      program={program}
      chosen={ids(draft.rows)}
      error={error}
      onChange={(rows) => set('rows', rows)}
    />
  );
}

const programLabel = (program: PlanProgram, t: (key: string, v: { name: string }) => string) =>
  program.status === 'off' ? t('program-off', { name: program.name }) : program.name;

/** A group of checkboxes with its help and its refusal. */
function Group({
  legend,
  help,
  error,
  children,
}: {
  readonly legend: string;
  readonly help: string;
  readonly error: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="mb-1 p-0 text-sm font-medium text-fg">{legend}</legend>
      <p className="text-sm text-fg-muted">{help}</p>
      {error === undefined ? null : (
        <p role="alert" className="text-sm text-critical-fg">
          {error}
        </p>
      )}
      {children}
    </fieldset>
  );
}

/** The plans to show, the chosen ones first and in the order they are drawn. */
function PlansField({
  program,
  chosen,
  error,
  onChange,
}: {
  readonly program: PlanProgram;
  readonly chosen: readonly string[];
  readonly error: string | undefined;
  readonly onChange: (planIds: readonly string[]) => void;
}) {
  const t = useTranslations('content.pages.editor.plans');
  const tools = useTranslations('content.pages.editor.tools');
  const byId = new Map(program.plans.map((plan) => [plan.id, plan]));
  const rows = [
    ...chosen,
    ...program.plans.map((plan) => plan.id).filter((id) => !chosen.includes(id)),
  ];
  return (
    <Group legend={t('plans')} help={t('plans-help')} error={error}>
      {program.plans.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('plans-none')}</p>
      ) : null}
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {rows.map((id, index) => {
          const plan = byId.get(id);
          const name = plan?.name ?? t('plan-gone');
          const on = index < chosen.length;
          return (
            <li key={id} className="flex min-h-11 items-center justify-between gap-2">
              <CheckboxRow
                label={name}
                {...(plan?.published === false ? { help: t('plan-unpublished') } : {})}
                checked={on}
                onChange={(event) =>
                  onChange(
                    event.target.checked ? [...chosen, id] : chosen.filter((one) => one !== id),
                  )
                }
              />
              {on && chosen.length > 1 ? (
                <div className="flex shrink-0 items-center">
                  <IconButton
                    icon="chevron-up"
                    label={tools('up', { name })}
                    disabled={index === 0}
                    onClick={() => onChange(moved(chosen, index, -1))}
                  />
                  <IconButton
                    icon="chevron-down"
                    label={tools('down', { name })}
                    disabled={index === chosen.length - 1}
                    onClick={() => onChange(moved(chosen, index, 1))}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Group>
  );
}

/** The rows of the comparison, in the program's order of benefits. */
function RowsField({
  program,
  chosen,
  error,
  onChange,
}: {
  readonly program: PlanProgram;
  readonly chosen: readonly string[];
  readonly error: string | undefined;
  readonly onChange: (rows: readonly string[]) => void;
}) {
  const t = useTranslations('content.pages.editor.plans');
  const all = [
    ...program.benefits,
    // A row whose benefit no plan has any more stays to be unticked.
    ...chosen.filter((key) => !program.benefits.includes(key)),
  ];
  const labelOf = (key: string): string => {
    const words = `benefit.${key.replaceAll('.', '-')}`;
    return t.has(words) ? t(words) : key;
  };
  return (
    <Group
      legend={t('rows')}
      help={all.length === 0 ? t('rows-none') : t('rows-help')}
      error={error}
    >
      {all.map((key) => (
        <CheckboxRow
          key={key}
          label={labelOf(key)}
          checked={chosen.includes(key)}
          onChange={(event) =>
            onChange(
              all.filter((one) => (one === key ? event.target.checked : chosen.includes(one))),
            )
          }
        />
      ))}
    </Group>
  );
}
