'use client';

import { Badge, Button, EmptyState, PageHeader } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { shortInstantInZone } from '../../shared/format.ts';
import { dateFormat, partsText } from '../../shared/intl.ts';
import { whenText } from './slider-tools.ts';
import { SLIDERS_PATH, type SliderViewKind, type SlideWhen } from './slider-types.ts';

// CMS › Sliders › Schedule (slider design v5, sample 10; PR 3.1): the published sliders over the
// next 30 days from the start of today on the Market's clock, as the API draws them. A wide screen
// gets one bar row per slide; a phone gets the list of starts and ends. Nothing is changed here.

export interface ScheduleSpan {
  readonly start: string;
  readonly end: string;
}
export interface ScheduleSlide {
  readonly id: string;
  readonly name: string | null;
  readonly when: SlideWhen;
  readonly off: boolean;
  readonly followsOffer: boolean;
  readonly fallback: boolean;
  readonly spans: readonly ScheduleSpan[];
}
export interface ScheduleSlider {
  readonly id: string;
  readonly name: string;
  readonly view: SliderViewKind;
  readonly paused: boolean;
  readonly onPage: boolean;
  readonly hasFallback: boolean;
  readonly slides: readonly ScheduleSlide[];
  readonly gaps: readonly ScheduleSpan[];
}
/** `GET storefront/admin/sliders/schedule`. */
export interface SliderScheduleView {
  readonly from: string;
  readonly to: string;
  readonly timeZone: string | null;
  readonly days: number;
  readonly sliders: readonly ScheduleSlider[];
}

/** Gaps written out under a slider; a slide that runs every day leaves one a day (Reza, PR 3.1). */
const GAPS_SHOWN = 3;

/** Where a span sits on the bar, in percent of the 30 days. */
function place(span: ScheduleSpan, from: number, length: number) {
  const left = ((Date.parse(span.start) - from) / length) * 100;
  const width = ((Date.parse(span.end) - Date.parse(span.start)) / length) * 100;
  return { insetInlineStart: `${Math.max(0, left)}%`, width: `${Math.max(0.4, width)}%` };
}

/** The starts and ends of the 30 days in time order, for the phone list. */
function changesOf(slider: ScheduleSlider, from: number, to: number) {
  const out: { at: string; slide: string; kind: 'starts' | 'ends' }[] = [];
  slider.slides.forEach((slide, index) => {
    // A weekly slide is one line of its own (its 30 days of starts would fill a phone), and a
    // switched-off slide does not start at all.
    if (slide.off || slide.when.kind === 'weekly') return;
    const name = slide.name ?? `#${index + 1}`;
    for (const span of slide.spans) {
      if (Date.parse(span.start) > from) out.push({ at: span.start, slide: name, kind: 'starts' });
      if (Date.parse(span.end) < to) out.push({ at: span.end, slide: name, kind: 'ends' });
    }
  });
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function SliderSchedule({ schedule }: { readonly schedule: SliderScheduleView | null }) {
  const t = useTranslations('content.sliders.schedule');
  const tv = useTranslations('content.sliders');
  const locale = useLocale();
  const router = useRouter();
  const header = (
    <PageHeader
      title={t('title')}
      actions={
        <Button variant="secondary" onClick={() => router.push(SLIDERS_PATH)}>
          {t('back')}
        </Button>
      }
    />
  );
  if (schedule === null) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {t('unavailable')}
        </p>
      </div>
    );
  }
  const clock = schedule.timeZone ?? 'UTC';
  const from = Date.parse(schedule.from);
  const to = Date.parse(schedule.to);
  const length = to - from;
  const write = (instant: string) => shortInstantInZone(instant, locale, clock, true);
  const range = ({ start, end }: ScheduleSpan) =>
    partsText([write(start), write(end)], locale, ' – ');
  const dayLabel = dateFormat(locale, {
    timeZone: clock,
    day: 'numeric',
    month: 'short',
  });
  // A mark at the start of every 7th day of the Market (days can be 23 or 25 hours long).
  const weeks = Array.from({ length: Math.ceil(schedule.days / 7) }, (_, n) => {
    const at = from + n * 7 * 86_400_000;
    return { at, label: dayLabel.format(at), left: ((at - from) / length) * 100 };
  });

  return (
    <div className="flex flex-col gap-4">
      {header}
      <p className="m-0 text-sm text-fg-muted">
        {schedule.timeZone === null ? t('no-zone') : t('zone', { zone: schedule.timeZone })}
      </p>
      {schedule.sliders.length === 0 ? (
        <EmptyState icon="image" title={t('empty')} />
      ) : (
        schedule.sliders.map((slider) => {
          const changes = changesOf(slider, from, to);
          return (
            <section
              key={slider.id}
              aria-labelledby={`schedule-${slider.id}`}
              className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 id={`schedule-${slider.id}`} className="m-0 text-base font-semibold">
                  <Link
                    href={`${SLIDERS_PATH}/${slider.id}`}
                    className="text-link underline-offset-2 hover:underline"
                  >
                    <bdi>{slider.name}</bdi>
                  </Link>
                </h2>
                <Badge tone="neutral">{tv(`view.${slider.view}`)}</Badge>
                {slider.paused ? <Badge tone="attention">{t('paused')}</Badge> : null}
                {slider.onPage ? null : <Badge tone="neutral">{t('not-on-page')}</Badge>}
              </div>
              {/* Wide screens: one bar per slide over the 30 days. */}
              <div className="hidden flex-col gap-1.5 md:flex">
                {/* Time runs from left to right in every language, as in the charts. */}
                <div className="ms-56 text-xs text-fg-muted" aria-hidden="true">
                  <div dir="ltr" className="relative h-5">
                    {weeks.map((week) => (
                      <span
                        key={week.at}
                        className="absolute top-0 border-s border-line ps-1"
                        style={{ insetInlineStart: `${week.left}%` }}
                      >
                        {week.label}
                      </span>
                    ))}
                  </div>
                </div>
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                  {slider.slides.map((slide, index) => {
                    const name = slide.name ?? t('slide-unnamed', { n: index + 1 });
                    const note = slide.off
                      ? t('off')
                      : slide.followsOffer
                        ? t('follows-offer')
                        : slide.fallback
                          ? t('fallback')
                          : null;
                    return (
                      <li key={slide.id} className="flex items-center gap-2">
                        <span className="flex w-54 shrink-0 flex-col text-sm" title={name}>
                          <span className="truncate">
                            <bdi>{name}</bdi>
                          </span>
                          {note === null ? null : (
                            <span className="text-xs text-fg-muted">{note}</span>
                          )}
                        </span>
                        <span dir="ltr" className="relative h-4 flex-1 rounded bg-muted">
                          {slide.spans.map((span) => (
                            <span
                              key={span.start}
                              title={range(span)}
                              className={`absolute top-0 h-4 rounded ${
                                slide.off ? 'bg-neutral-bg' : 'bg-accent'
                              }`}
                              style={place(span, from, length)}
                            />
                          ))}
                        </span>
                      </li>
                    );
                  })}
                  <li className="flex items-center gap-2">
                    <span className="w-54 shrink-0 text-sm text-fg-muted">{t('gaps')}</span>
                    <span dir="ltr" className="relative h-4 flex-1">
                      {slider.gaps.map((gap) => (
                        <span
                          key={gap.start}
                          title={range(gap)}
                          className="absolute top-0 h-4 rounded border border-dashed border-attention-border bg-attention-bg"
                          style={place(gap, from, length)}
                        />
                      ))}
                    </span>
                  </li>
                </ul>
              </div>
              {/* Gaps in words, on every screen: what buyers get when nothing else runs. */}
              {slider.gaps.length === 0 ? (
                <p className="m-0 text-sm text-fg-muted">{t('no-gaps')}</p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                  {slider.gaps.slice(0, GAPS_SHOWN).map((gap) => (
                    <li key={gap.start}>
                      {slider.hasFallback ? t('gap-fallback') : t('gap-nothing')}: {range(gap)}
                    </li>
                  ))}
                  {slider.gaps.length > GAPS_SHOWN ? (
                    <li className="text-fg-muted">
                      {t('more-gaps', { count: slider.gaps.length - GAPS_SHOWN })}
                    </li>
                  ) : null}
                </ul>
              )}
              {/* Phones: the starts and ends in time order. */}
              <div className="flex flex-col gap-1 md:hidden">
                <h3 className="m-0 text-sm font-medium">{t('changes')}</h3>
                {slider.slides.flatMap((slide, index) =>
                  slide.when.kind === 'weekly' && !slide.off ? (
                    <p key={slide.id} className="m-0 text-sm">
                      <bdi>{slide.name ?? t('slide-unnamed', { n: index + 1 })}</bdi>:{' '}
                      {whenText(slide.when, tv, write, locale)}
                    </p>
                  ) : (
                    []
                  ),
                )}
                {changes.length === 0 ? (
                  <p className="m-0 text-sm text-fg-muted">{t('no-changes')}</p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                    {changes.map((change) => (
                      <li key={`${change.at}-${change.kind}-${change.slide}`}>
                        {change.slide}: {t(change.kind, { at: write(change.at) })}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
