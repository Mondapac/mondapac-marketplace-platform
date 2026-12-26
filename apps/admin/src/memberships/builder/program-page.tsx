'use client';

import {
  ActionMenu,
  BackLink,
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  EmptyState,
  PageHeader,
  SettingsViewOnlyBanner,
  Tabs,
  tabIdOf,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { partsText } from '../../shared/intl.ts';
import { NewPlanDialog } from './create-dialogs.tsx';
import { isSold } from './draft-form.ts';
import { PlanBadges } from './plan-parts.tsx';
import { LevelDrawer, OfferDrawer } from './program-drawers.tsx';
import { ProgramStatusBadge } from './program-status.tsx';
import { ProgramSwitch } from './program-switch.tsx';
import {
  byRank,
  planHref,
  PROGRAMS_HREF,
  shownContent,
  type BuilderPlan,
  type Library,
  type Program,
  type RefLists,
} from './types.ts';
import { usePieceText } from './use-piece-text.ts';
import { useTab } from './use-tab.ts';

const PANEL_ID = 'program';
type ProgramTab = 'levels' | 'passes';
const tabOf = (value: string | null): ProgramTab => (value === 'passes' ? 'passes' : 'levels');

type Open =
  | { readonly kind: 'level'; readonly planId: string }
  | { readonly kind: 'offer'; readonly planId: string; readonly index: number | null }
  | { readonly kind: 'add' };

/**
 * One program on one page: its levels side by side (cards on a phone) and what is sold for them.
 * Every edit here is an edit of a plan's draft, the same draft its own page shows.
 */
export function ProgramPage({
  program: initial,
  library,
  refs,
  canEdit,
  canPublish,
  csrfToken,
  initialTab,
}: {
  readonly program: Program;
  readonly library: Library;
  readonly refs: RefLists;
  readonly canEdit: boolean;
  readonly canPublish: boolean;
  readonly csrfToken: string;
  readonly initialTab: string | null;
}) {
  const locale = useLocale();
  const t = useTranslations('memberships.builder');
  const text = usePieceText(library, refs);
  const [program, setProgram] = useState(initial);
  const [tab, setTab] = useTab(initialTab, tabOf);
  const canSwitch = canPublish && program.status !== 'retired';
  const [open, setOpen] = useState<Open | null>(null);
  const { audience } = program;
  const plans = byRank(program.plans);
  const retired = program.status === 'retired';
  const canChange = (plan: BuilderPlan) => canEdit && !retired && plan.retiredAt === null;
  const editable = canEdit && !retired;
  const saleKind = audience === 'buyer' ? 'pass' : 'fee';

  // One column for each benefit a level gives, in the library's order; one it lacks comes last.
  const used = new Set(
    plans.flatMap((plan) => shownContent(plan)?.benefits.map((use) => use.key) ?? []),
  );
  const columns = [
    ...library.benefits.filter((piece) => used.delete(piece.key)),
    ...[...used].map((key) => ({ key, label: key })),
  ];

  function entryText(plan: BuilderPlan): string {
    const content = shownContent(plan);
    const kinds = [...new Set(content?.offers.map((offer) => offer.kind))].map(text.offerKind);
    const ways = [
      ...(plan.isDefault ? [t('everyone')] : []),
      ...[content === null ? null : text.treeText(content.entryConditions)].filter(
        (each) => each !== null,
      ),
      ...kinds,
    ];
    return ways.length === 0 ? t('ways.none') : partsText(ways, locale, '; ');
  }

  const sales = plans.flatMap((plan) =>
    (shownContent(plan)?.offers ?? []).flatMap((offer, index) =>
      isSold(offer.kind) ? [{ plan, offer, index }] : [],
    ),
  );
  const opened =
    open === null || open.kind === 'add'
      ? undefined
      : program.plans.find((plan) => plan.id === open.planId);
  const drawer = {
    program,
    library,
    refs,
    csrfToken,
    onClose: () => setOpen(null),
    onSaved: (saved: BuilderPlan) =>
      setProgram((current) => ({
        ...current,
        plans: current.plans.map((plan) => (plan.id === saved.id ? saved : plan)),
      })),
  };
  const labelledCell = (label: string, value: string) => (
    <td key={label} className={CARD_TABLE.labelled} data-label={label}>
      <span className="wrap-break-word">{value}</span>
    </td>
  );
  const link = (plan: BuilderPlan) => (
    <a className="font-medium text-link underline" href={planHref(program.id, plan.id)}>
      <bdi>{plan.name}</bdi>
    </a>
  );

  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href={PROGRAMS_HREF} label={t('programs')} />
        <PageHeader
          title={program.name}
          {...(canSwitch ? {} : { badges: <ProgramStatusBadge status={program.status} /> })}
          actions={
            <>
              {canSwitch ? (
                <ProgramSwitch
                  program={program}
                  csrfToken={csrfToken}
                  onChanged={({ status, version }) =>
                    setProgram((current) => ({ ...current, status, version }))
                  }
                />
              ) : null}
              {!editable ? null : tab === 'levels' ? (
                <Button onClick={() => setOpen({ kind: 'add' })}>
                  {t('add-level', { audience })}
                </Button>
              ) : (
                <ActionMenu
                  label={t('sale.add', { audience })}
                  title={t('sale.for', { audience })}
                  disabled={!plans.some(canChange)}
                  items={plans.filter(canChange).map((plan) => ({
                    id: plan.id,
                    label: plan.name,
                    onSelect: () => setOpen({ kind: 'offer', planId: plan.id, index: null }),
                  }))}
                />
              )}
            </>
          }
        />
      </div>
      {retired ? (
        <Banner tone="info">{t('program-retired')}</Banner>
      ) : canEdit ? null : (
        <SettingsViewOnlyBanner title={t('view-only.title')}>
          {t('view-only.body')}
        </SettingsViewOnlyBanner>
      )}
      <Tabs
        label={t('parts')}
        panelId={PANEL_ID}
        activeId={tab}
        onSelect={(id) => setTab(tabOf(id))}
        items={[
          { id: 'levels', label: t('levels', { audience }), help: 'levels' },
          { id: 'passes', label: t('sale.title', { audience }), help: 'passes' },
        ]}
      />
      <div
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={tabIdOf(PANEL_ID, tab)}
        className="relative overflow-x-auto rounded-lg border border-line bg-surface"
      >
        {tab === 'levels' ? (
          plans.length === 0 ? (
            <EmptyState size="compact" icon="star" title={t('levels-empty', { audience })} />
          ) : (
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('levels', { audience })}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  {[
                    t('col.plan', { audience }),
                    t('col.enter'),
                    ...columns.map((column) => column.label),
                    t('col.live'),
                  ].map((label) => (
                    <th key={label} scope="col" className="px-4 py-3 text-start font-medium">
                      {label}
                    </th>
                  ))}
                  {editable ? (
                    <th scope="col" className={CARD_TABLE.actionsHead}>
                      <span className="sr-only">{t('col.actions')}</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                {plans.map((plan) => {
                  const benefits = shownContent(plan)?.benefits ?? [];
                  return (
                    <tr key={plan.id} className={CARD_TABLE.row}>
                      <td className={CARD_TABLE.cell}>
                        <span className="flex flex-wrap items-center gap-2">
                          {link(plan)}
                          <PlanBadges plan={{ ...plan, hasDraft: plan.draft !== null }} />
                        </span>
                      </td>
                      {labelledCell(t('col.enter'), entryText(plan))}
                      {columns.map((column) => {
                        const use = benefits.find((each) => each.key === column.key);
                        return labelledCell(
                          column.label,
                          use === undefined ? '-' : text.benefitText(use),
                        );
                      })}
                      {labelledCell(
                        t('col.live'),
                        plan.live === null
                          ? t('not-live')
                          : t('version', { number: plan.live.number }),
                      )}
                      {editable ? (
                        <td className={CARD_TABLE.actions}>
                          {canChange(plan) ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              aria-label={t('edit-name', { name: plan.name })}
                              onClick={() => setOpen({ kind: 'level', planId: plan.id })}
                            >
                              {t('edit')}
                            </Button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : sales.length === 0 ? (
          <EmptyState size="compact" icon="wallet" title={t('sale.empty', { audience })} />
        ) : (
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('sale.title', { audience })}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                {[
                  t('col.plan', { audience }),
                  t('offer.price'),
                  t('sale.length'),
                  t('offer.capacity'),
                ].map((label) => (
                  <th key={label} scope="col" className="px-4 py-3 text-start font-medium">
                    {label}
                  </th>
                ))}
                {editable ? (
                  <th scope="col" className={CARD_TABLE.actionsHead}>
                    <span className="sr-only">{t('col.actions')}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className={CARD_TABLE.body}>
              {sales.map(({ plan, offer, index }) => {
                const price =
                  offer.price === null
                    ? '-'
                    : text.money(offer.price.amountMinor, offer.price.currency);
                return (
                  <tr key={`${plan.id}:${index}`} className={CARD_TABLE.row}>
                    <td className={CARD_TABLE.cell}>
                      <span className="flex flex-wrap items-center gap-2">
                        {link(plan)}
                        {plan.draft === null ? null : <Badge tone="attention">{t('draft')}</Badge>}
                      </span>
                    </td>
                    {labelledCell(t('offer.price'), price)}
                    {labelledCell(t('sale.length'), t('unit.months', { count: offer.months }))}
                    {labelledCell(
                      t('offer.capacity'),
                      offer.capacity === null ? t('no-limit') : String(offer.capacity),
                    )}
                    {editable ? (
                      <td className={CARD_TABLE.actions}>
                        {canChange(plan) ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-label={t('sale.edit', { plan: plan.name, price })}
                            onClick={() => setOpen({ kind: 'offer', planId: plan.id, index })}
                          >
                            {t('edit')}
                          </Button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {open?.kind === 'add' ? (
        <NewPlanDialog
          program={program}
          nameMax={library.limits.nameLength}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'level' && opened !== undefined ? (
        <LevelDrawer {...drawer} plan={opened} />
      ) : null}
      {open?.kind === 'offer' && opened !== undefined ? (
        <OfferDrawer
          {...drawer}
          plan={opened}
          index={open.index}
          kind={
            open.index === null
              ? saleKind
              : (shownContent(opened)?.offers[open.index]?.kind ?? saleKind)
          }
        />
      ) : null}
    </div>
  );
}
