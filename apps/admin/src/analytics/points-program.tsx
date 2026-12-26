import { Badge, DashboardCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { kpiMoney, kpiRate } from '../dashboard/kpi-format.ts';
import { CardSkeleton, Slot, part, useRange, type CardProps } from '../dashboard/kpi-parts.tsx';
import { FIGURE, Hint, MUTED, Tile, failedCard } from '../dashboard/kpi-phase2.tsx';
import { MIN_ORDERS } from '../dashboard/kpis.tsx';
import type { PointsProgramKpis } from '../dashboard/kpi-types.ts';
import { FigureRow, SMALL_TITLE } from './coupons.tsx';

/** Opens the members of the points program. */
export const POINTS_MEMBER_VIEW = 'loyalty.member.view';
const MEMBERS_HREF = '/points-program/members';
/** Under the key of the card itself. */
const REPORT_HREF = '/points-program/report';

type Available = Extract<PointsProgramKpis, { status: 'available' }>;
const LINK = 'text-link underline';

const usePoints = () => {
  const locale = useLocale();
  return (points: string) => formatCount(Number(points), false, locale);
};

function Period({ k }: { readonly k: Available }) {
  const t = useTranslations('analytics.marketing');
  const locale = useLocale();
  const points = usePoints();
  const tile = (label: string, value: string | null, hint?: string) => (
    <Tile
      label={label}
      hint={value === null ? t('points.held-back', { minimum: MIN_ORDERS }) : hint}
    >
      {value === null ? (
        <span className="text-sm font-medium text-fg-secondary">{t('not-enough')}</span>
      ) : (
        <span className={FIGURE}>{points(value)}</span>
      )}
    </Tile>
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {k.open ? null : <p className={`m-0 ${MUTED}`}>{t('points.off')}</p>}
      <div className="grid grid-cols-2 gap-3 lg:gap-x-8">
        {tile(t('points.given'), k.given)}
        {tile(
          t('points.used'),
          k.used,
          k.usedBp === null
            ? undefined
            : t('points.of-given', { share: kpiRate(k.usedBp, locale) }),
        )}
      </div>
    </div>
  );
}

function ReportLink() {
  const t = useTranslations('analytics.marketing.points');
  return (
    <a
      className={`inline-flex min-h-11 items-center text-xs font-medium lg:min-h-0 ${LINK}`}
      href={REPORT_HREF}
    >
      {t('report')}
    </a>
  );
}

function Owed({ owed }: { readonly owed: Available['owed'] }) {
  const t = useTranslations('analytics.marketing');
  const locale = useLocale();
  const points = usePoints();
  if (owed === null) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-lg font-medium text-fg-secondary">{t('not-enough')}</span>
        <span className={MUTED}>{t('points.held-back', { minimum: MIN_ORDERS })}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <span className="text-sm text-fg-secondary">
        <span className="text-2xl font-semibold tabular-nums text-fg">{points(owed.points)}</span>{' '}
        {t('points.unused')}
      </span>
      {/* On a phone the badge has a line of its own. */}
      <div className="flex flex-col items-start gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
        <span className="text-sm text-fg-secondary">
          {owed.amount === null
            ? t('points.no-price')
            : t('points.owed', { amount: kpiMoney(owed.amount, locale) })}
        </span>
        {owed.passed === null ? null : (
          <Badge tone={owed.passed ? 'attention' : 'success'}>
            {t(owed.passed ? 'points.level.passed' : 'points.level.under')}
          </Badge>
        )}
      </div>
    </div>
  );
}

/** "Bronze 1,940 · Silver 310", with the club's name where there is more than one. */
function useLevels(k: Available): string | null {
  const t = useTranslations('analytics.marketing.points.members');
  if (k.levels === null || k.levels.length === 0) return null;
  const clubs = new Set(k.levels.map(({ programId }) => programId));
  return [
    ...k.levels.map(({ programName, name, members }) =>
      clubs.size === 1
        ? t('level', { level: name, count: members })
        : t('club-level', { club: programName, level: name, count: members }),
    ),
    ...(k.withoutLevel === null || k.withoutLevel === 0
      ? []
      : [t('none', { count: k.withoutLevel })]),
  ].join(' · ');
}

function Now({ k }: { readonly k: Available }) {
  const t = useTranslations('analytics.marketing');
  const locale = useLocale();
  const points = usePoints();
  const levels = useLevels(k);
  const held = t('points.held-back', { minimum: MIN_ORDERS });
  const figure = (value: string | null) =>
    value === null ? (
      <span className="shrink-0 font-medium text-fg-secondary">{t('not-enough')}</span>
    ) : (
      <span className="shrink-0 font-semibold tabular-nums text-fg">{points(value)}</span>
    );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className={SMALL_TITLE}>{t('points.now')}</h3>
      <div className="grid gap-x-8 gap-y-4 lg:grid-cols-2">
        <div className="flex flex-col items-start gap-1">
          <Owed owed={k.owed} />
          <ReportLink />
        </div>
        <ul className="m-0 flex list-none flex-col p-0">
          <FigureRow
            label={t('points.pending.label')}
            about={[t('points.pending.about'), ...(k.pending === null ? [held] : [])].join(' · ')}
          >
            {figure(k.pending)}
          </FigureRow>
          {k.ending === null ? null : (
            <FigureRow
              label={t('points.ending.label', { days: k.ending.days })}
              about={[
                t('points.ending.about', { count: k.ending.members }),
                ...(k.ending.points === null
                  ? [k.ending.members < MIN_ORDERS ? held : t('points.ending-held')]
                  : []),
              ].join(' · ')}
            >
              {figure(k.ending.points)}
            </FigureRow>
          )}
          <FigureRow
            label={t(levels === null ? 'points.members.label' : 'points.members.by-level')}
            about={levels ?? t('points.members.about')}
          >
            <span className="shrink-0 font-semibold tabular-nums text-fg">
              {formatCount(k.members, false, locale)}
            </span>
          </FigureRow>
        </ul>
      </div>
    </div>
  );
}

/**
 * How the points program did in the period and what is owed now, the same figures as its report
 * (marketing plan PR 6.9). Named after the points; absent while the program is off with nothing to tell.
 */
export function PointsProgramCard({
  source,
  allowed,
  canOpenMembers,
}: Pick<CardProps, 'source' | 'allowed'> & { readonly canOpenMembers: boolean }) {
  const t = useTranslations('analytics.marketing');
  const range = useRange();
  const frame = { id: 'analytics-points', title: t('points.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={200} />}>
      {(result) => {
        const program = part(result, allowed.pointsProgram, (value) => value.pointsProgram);
        if (program.kind === 'hidden') return null;
        if (program.kind === 'failed') return failedCard(frame);
        const k = program.kpis;
        if (k.status === 'off') return null;
        const title = k.name ?? frame.title;
        const scope = range(program.value);
        return (
          <DashboardCard
            id={frame.id}
            title={title}
            {...(scope === null ? {} : { scope })}
            {...(canOpenMembers
              ? { action: { href: MEMBERS_HREF, label: t('points.action') } }
              : {})}
            titleAdornment={<Hint name={title} definition={t('points.definition')} />}
          >
            {k.status === 'not-enough-data' ? (
              <div className="flex flex-col gap-1">
                <span className="text-lg font-medium text-fg-secondary">{t('not-enough')}</span>
                <span className={MUTED}>
                  {!k.open
                    ? t('points.off-few', { minimum: k.minimum })
                    : k.none
                      ? t('points.none')
                      : t('points.too-few', { minimum: k.minimum })}
                </span>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <Period k={k} />
                <Now k={k} />
              </div>
            )}
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
