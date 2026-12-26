'use client';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  LinkButton,
  PageHeader,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { localToInstant } from '../content/slides/zone-time.ts';
import { dayInZone } from '../shared/format.ts';
import { dateFormat } from '../shared/intl.ts';
import { dayAfter } from './campaign-form.ts';
import { CampaignStateBadge } from './campaign-labels.tsx';
import {
  CAMPAIGNS_HREF,
  MAX_YEAR,
  MIN_YEAR,
  NEW_CAMPAIGN_HREF,
  calendarHref,
  calendarPath,
  campaignHref,
  occasionCampaignHref,
  occasionPath,
  occasionsHref,
  type CalendarOccasion,
  type MarketingCalendar,
} from './types.ts';

/** Where a span sits in the year, in percent of its length; what is outside is cut off. */
export function spanOf(
  year: number,
  zone: string,
  startsAt: string,
  endsAt: string,
): { readonly left: number; readonly width: number } | null {
  const edge = (of: number) => Date.parse(localToInstant(`${of}-01-01T00:00`, zone) ?? '');
  const [from, to] = [edge(year), edge(year + 1)];
  const start = Math.max(from, Date.parse(startsAt));
  const end = Math.min(to, Date.parse(endsAt));
  if (!(end > start)) return null;
  const share = (ms: number) => Math.round(((ms - from) / (to - from)) * 10_000) / 100;
  return { left: share(start), width: Math.max(0.5, share(end) - share(start)) };
}

/**
 * The marketing year (marketing plan section 6, PR 4.1): every campaign and occasion as a bar over
 * the twelve months, always with its dates in words. An admin confirms the days of an occasion for
 * each year; the system never works them out. Preparing starts some weeks before (the lighter bar).
 */
export function CampaignCalendar({
  year,
  initial,
  manager,
  csrfToken,
}: {
  readonly year: number;
  readonly initial: MarketingCalendar;
  /** Holds `marketing.campaign.manage`. */
  readonly manager: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('campaigns');
  const tc = useTranslations('campaigns.calendar');
  const locale = useLocale();
  const [calendar, setCalendar] = useState(initial);
  const [stale, setStale] = useState(false);
  const [dating, setDating] = useState<CalendarOccasion | null>(null);
  const { timeZone } = calendar;

  const refresh = async () => {
    const result = await callApi<MarketingCalendar>('GET', calendarPath(year));
    if (!result.ok && result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setStale(!result.ok);
    if (result.ok) setCalendar(result.body);
  };
  /** A plain day in words: read at noon UTC, so no zone moves it. */
  const day = (plain: string) => dayInZone(`${plain}T12:00:00Z`, locale, 'UTC');
  const midnight = (plain: string) => localToInstant(`${plain}T00:00`, timeZone) ?? '';

  const months = Array.from({ length: 12 }, (_, month) =>
    dateFormat(locale, { month: 'narrow', timeZone: 'UTC' }).format(
      new Date(Date.UTC(year, month, 1)),
    ),
  );
  const letters = (className: string) => (
    <div
      aria-hidden
      className={`grid-cols-12 text-center text-sm text-fg-muted ${className}`}
      dir="ltr"
    >
      {months.map((name, index) => (
        <span key={index}>{name}</span>
      ))}
    </div>
  );
  const track = (bars: ReactNode) => (
    <div className="min-w-0">
      {/* Below `lg` the bars stand under their names, so each has the months of its own. */}
      {letters('grid lg:hidden')}
      <div aria-hidden className="relative h-6 overflow-hidden rounded-sm bg-muted" dir="ltr">
        {months.map((_, index) =>
          index === 0 ? null : (
            <span
              key={index}
              className="absolute inset-y-0 border-s border-line"
              style={{ left: `${(index * 100) / 12}%` }}
            />
          ),
        )}
        {bars}
      </div>
    </div>
  );
  const bar = (startsAt: string, endsAt: string, look: string) => {
    const span = spanOf(year, timeZone, startsAt, endsAt);
    return span === null ? null : (
      <span
        className={`absolute inset-y-1 rounded-sm ${look}`}
        style={{ left: `${span.left}%`, width: `${span.width}%` }}
      />
    );
  };
  const row = 'grid gap-2 py-3 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-center lg:gap-4';
  const scale = (
    <div aria-hidden className="hidden lg:grid lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-4">
      <span />
      {letters('grid')}
    </div>
  );
  const confirmed = calendar.occasions.filter((one) => one.startsOn !== null);
  const waiting = calendar.occasions.filter((one) => one.startsOn === null);
  const plan = (one: CalendarOccasion) => (
    <LinkButton variant="secondary" href={occasionCampaignHref(one.key, one.year)}>
      {tc('plan')} <span className="sr-only">{`${one.name} ${one.year}`}</span>
    </LinkButton>
  );
  const date = (one: CalendarOccasion, label: 'confirm' | 'change') => (
    <Button variant="secondary" onClick={() => setDating(one)}>
      {tc(label)} <span className="sr-only">{`${one.name} ${one.year}`}</span>
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <BackLink href={CAMPAIGNS_HREF} label={t('detail.back')} />
      <PageHeader
        title={tc('title', { year: String(year) })}
        actions={
          <>
            {year > MIN_YEAR ? (
              <LinkButton variant="secondary" href={calendarHref(year - 1)}>
                {String(year - 1)}
              </LinkButton>
            ) : null}
            {year < MAX_YEAR ? (
              <LinkButton variant="secondary" href={calendarHref(year + 1)}>
                {String(year + 1)}
              </LinkButton>
            ) : null}
            <LinkButton variant="secondary" href={occasionsHref(year)}>
              {tc('occasions')}
            </LinkButton>
            {manager ? <LinkButton href={NEW_CAMPAIGN_HREF}>{t('new')}</LinkButton> : null}
          </>
        }
      />
      {stale ? <Banner tone="attention">{tc('stale')}</Banner> : null}
      {calendar.truncated ? <Banner tone="info">{tc('truncated')}</Banner> : null}

      <Card title={tc('campaigns')}>
        {calendar.campaigns.length === 0 ? (
          <EmptyState size="compact" icon="tag" title={tc('no-campaigns')} />
        ) : (
          <div>
            {scale}
            <ul className="divide-y divide-line-row">
              {calendar.campaigns.map((campaign) => (
                <li key={campaign.id} className={row}>
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <a
                        href={campaignHref(campaign.id)}
                        className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
                      >
                        <bdi>{campaign.name}</bdi>
                      </a>
                      <CampaignStateBadge state={campaign.state} />
                    </span>
                    <span className="text-sm text-fg-muted">
                      {t('runs', {
                        from: dayInZone(campaign.startsAt, locale, timeZone),
                        // An end at midnight is the end of the day before.
                        to: dayInZone(
                          new Date(Date.parse(campaign.endsAt) - 1).toISOString(),
                          locale,
                          timeZone,
                        ),
                      })}
                    </span>
                  </div>
                  {track(
                    bar(
                      campaign.startsAt,
                      campaign.endsAt,
                      campaign.state === 'DRAFT' ? 'border border-accent bg-surface' : 'bg-accent',
                    ),
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card title={tc('occasions')}>
        <p className="text-fg-muted">{tc('occasions-help')}</p>
        {calendar.occasions.length === 0 ? (
          <EmptyState size="compact" icon="tag" title={tc('no-occasions')} />
        ) : null}
        {confirmed.length === 0 ? null : (
          <div>
            {scale}
            <ul className="divide-y divide-line-row">
              {confirmed.map((one) => (
                <li key={`${one.key}-${one.year}`} className={row}>
                  <div className="flex min-w-0 flex-col items-start gap-1">
                    <span className="font-semibold wrap-anywhere">{`${one.name} ${one.year}`}</span>
                    <span className="text-sm text-fg-muted">
                      {t('runs', { from: day(one.startsOn ?? ''), to: day(one.endsOn ?? '') })}
                    </span>
                    <span className="text-sm text-fg-muted">
                      {tc('prepare', { day: day(one.prepareFrom ?? '') })}
                    </span>
                    {manager ? (
                      <span className="flex flex-wrap gap-2 pt-1">
                        {plan(one)}
                        {date(one, 'change')}
                      </span>
                    ) : null}
                  </div>
                  {track(
                    <>
                      {bar(
                        midnight(one.prepareFrom ?? ''),
                        midnight(one.startsOn ?? ''),
                        'border border-line-input bg-surface',
                      )}
                      {bar(
                        midnight(one.startsOn ?? ''),
                        midnight(dayAfter(one.endsOn ?? one.startsOn ?? '')),
                        'bg-attention-fg',
                      )}
                    </>,
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {waiting.length === 0 ? null : (
          <section aria-label={tc('waiting')} className="flex flex-col gap-2">
            <h3 className="font-semibold">{tc('waiting')}</h3>
            <ul className="divide-y divide-line-row">
              {waiting.map((one) => (
                <li
                  key={`${one.key}-${one.year}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold wrap-anywhere">
                        {`${one.name} ${one.year}`}
                      </span>
                      <Badge tone="attention">{tc('unconfirmed')}</Badge>
                    </span>
                    <span className="text-sm text-fg-muted">
                      {tc('usually', { when: one.when, count: one.leadWeeks })}
                    </span>
                  </div>
                  {manager ? date(one, 'confirm') : null}
                </li>
              ))}
            </ul>
          </section>
        )}
      </Card>

      {dating === null ? null : (
        <OccasionDatesDialog
          occasion={dating}
          csrfToken={csrfToken}
          onClose={() => setDating(null)}
          onDone={() => {
            toast.success(tc('done', { name: `${dating.name} ${dating.year}` }));
            setDating(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

type DateField = 'startsOn' | 'endsOn';
/** The answers of the route the dialog words; anything else is "Check this day". */
const DATE_WORDS: ReadonlySet<string> = new Set(['other-year', 'before-start', 'too-long']);

/** The first and last day of an occasion in one year, from the admin's own source. */
function OccasionDatesDialog({
  occasion,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly occasion: CalendarOccasion;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('campaigns');
  const tc = useTranslations('campaigns.calendar');
  const { key, year } = occasion;
  const [days, setDays] = useState({
    startsOn: occasion.startsOn ?? '',
    endsOn: occasion.endsOn ?? '',
  });
  const [errors, setErrors] = useState<Readonly<Partial<Record<DateField, string>>>>({});
  const [failed, setFailed] = useState<'network' | 'denied' | 'generic' | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  async function save() {
    if (busy.current) return;
    setFailed(null);
    const missing = (['startsOn', 'endsOn'] as const).filter((field) => days[field] === '');
    if (missing.length > 0) {
      setErrors(Object.fromEntries(missing.map((field) => [field, 'required'])));
      return;
    }
    busy.current = true;
    setSaving(true);
    const result = await callApi('PUT', occasionPath(key, year), days, csrfToken);
    busy.current = false;
    setSaving(false);
    if (result.ok) {
      onDone();
      return;
    }
    const { status, code, details } = result.failure;
    if (status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const found: Partial<Record<DateField, string>> = {};
    for (const field of details?.fields ?? []) {
      if (field.path === 'startsOn' || field.path === 'endsOn') {
        found[field.path] = DATE_WORDS.has(field.code) ? field.code : 'value';
      }
    }
    setErrors(found);
    if (Object.keys(found).length === 0) {
      setFailed(code === 'network' ? 'network' : status === 403 ? 'denied' : 'generic');
    }
  }
  const field = (name: DateField) => ({
    type: 'date' as const,
    value: days[name],
    error: errors[name] === undefined ? undefined : tc(`error.${errors[name]}`, { year }),
    onChange: (event: { target: { value: string } }) => {
      setDays((current) => ({ ...current, [name]: event.target.value }));
      setErrors((current) => ({ ...current, [name]: undefined }));
    },
  });

  return (
    <Dialog
      open
      title={tc('dialog.title', { name: `${occasion.name} ${year}` })}
      onClose={() => (saving ? undefined : onClose())}
      actions={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {t('dialog.cancel')}
          </Button>
          <Button type="submit" form="occasion-dates" loading={saving}>
            {tc('dialog.action')}
          </Button>
        </>
      }
    >
      <form
        id="occasion-dates"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <p>{tc('dialog.body', { when: occasion.when })}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label={tc('dialog.starts')} {...field('startsOn')} />
          <TextField label={tc('dialog.ends')} {...field('endsOn')} />
        </div>
        {occasion.startsOn === null ? null : (
          <p className="text-sm text-fg-muted">{tc('dialog.keeps')}</p>
        )}
        {failed === null ? null : <Banner tone="critical">{tc(`error.${failed}`)}</Banner>}
      </form>
    </Dialog>
  );
}
