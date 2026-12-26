'use client';

import { Badge, Button, Icon, Menu, SWITCH_HIT_AREA, Switch } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { RefObject } from 'react';
import { shortInstantInZone } from '../../shared/format.ts';
import { partsText } from '../../shared/intl.ts';
import { PickedList } from '../../shared/picker/picked-list.tsx';
import { HiddenByCampaignNote } from '../campaign-dates/campaign-notes.tsx';
import { isHidden } from '../campaign-dates/content-campaigns.ts';
import { sameSlide } from './slider-document.ts';
import { slideName, whenText, type SliderTools } from './slider-tools.ts';
import type { Slide, SliderDocument, SliderGates, SliderView } from './slider-types.ts';

const TONES = {
  live: 'success',
  standby: 'neutral',
  scheduled: 'info',
  ended: 'neutral',
  off: 'neutral',
  'link-problem': 'critical',
  unknown: 'attention',
  'offer-waiting': 'neutral',
  'offer-ended': 'neutral',
  'offer-held': 'attention',
} as const;

export interface SlideRowActions {
  readonly onOpen: (id: string, at?: 'link') => void;
  readonly onSwitch: (slide: Slide, on: boolean) => void;
  readonly onDuplicate: (slide: Slide) => void;
  readonly onRemove: (slide: Slide) => void;
  readonly onFallback: (id: string | null) => void;
  readonly onOrder: (ids: string[]) => void;
}

/**
 * The slides in their order, each with what it opens, when it runs and what its published copy does
 * now. The switch of a row acts on the site at once (it is not part of the draft): only a slide
 * buyers can already get has a working one, and it is locked while the published link opens nothing.
 */
export function SlideRows({
  document,
  view,
  gates,
  tools,
  busy,
  problem,
  emptyFocus,
  actions,
}: {
  readonly document: SliderDocument;
  readonly view: SliderView;
  readonly gates: SliderGates;
  readonly tools: SliderTools;
  /** The switch that waits for its answer; no other is pressed meanwhile. */
  readonly busy: boolean;
  /** Why the last press of a switch was refused. */
  readonly problem: { readonly id: string; readonly text: string } | null;
  readonly emptyFocus: RefObject<HTMLElement | null>;
  readonly actions: SlideRowActions;
}) {
  const t = useTranslations('content.sliders');
  const locale = useLocale();
  const { facts, limits, disabled } = tools;
  const known = new Map(document.slides.map((slide, index) => [slide.id, { slide, index }]));
  const published = new Map(view.published?.document.slides.map((slide) => [slide.id, slide]));
  const full = document.slides.length >= limits.slides;

  const linkProblem = (slide: Slide) => {
    const status = facts.linkOf(slide);
    return status === null || status === 'live' || status === 'unknown' ? null : status;
  };

  return (
    <PickedList
      ordered={gates.canEdit}
      detailed
      removable={false}
      disabled={disabled}
      emptyFocus={emptyFocus}
      onOpen={(id) => actions.onOpen(id)}
      rows={document.slides.map((slide, index) => ({
        value: slide.id,
        label: slideName(slide, index, t),
        description: partsText(
          [
            slide.target === null
              ? t('opens.nothing')
              : `${t(`kind.${slide.target.kind}`)}: ${facts.nameOf(slide.target)}`,
            whenText(
              slide.when,
              t,
              (at) => shortInstantInZone(at, locale, tools.zone, true),
              locale,
            ),
          ],
          locale,
        ),
        image: slide.picture === null ? null : tools.pictureUrl(slide.picture.ref),
      }))}
      onChange={actions.onOrder}
      controls={(id) => {
        const entry = known.get(id);
        if (entry === undefined) return null;
        const { slide, index } = entry;
        const name = slideName(slide, index, t);
        const broken = linkProblem(slide) !== null && gates.canEdit;
        const fallback = document.fallbackSlideId === id;
        return (
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-control="edit"
              aria-label={
                broken
                  ? t('rows.fix-named', { name })
                  : t(gates.canEdit ? 'rows.edit-named' : 'rows.view-named', { name })
              }
              className="max-sm:min-h-11"
              onClick={() => actions.onOpen(id, broken ? 'link' : undefined)}
            >
              {broken ? t('rows.fix') : t(gates.canEdit ? 'rows.edit' : 'rows.view')}
            </Button>
            {gates.canEdit ? (
              <Menu
                label={t('list.actions-for', { name })}
                items={[
                  {
                    id: 'duplicate',
                    label: t('rows.duplicate'),
                    disabled: disabled || full,
                    ...(full ? { reason: t('rows.full', { max: limits.slides }) } : {}),
                    onSelect: () => actions.onDuplicate(slide),
                  },
                  {
                    id: 'fallback',
                    label: fallback ? t('rows.no-fallback') : t('rows.make-fallback'),
                    disabled: disabled || (!fallback && slide.when.kind === 'offer'),
                    ...(!fallback && slide.when.kind === 'offer'
                      ? { reason: t('offer.not-fallback') }
                      : {}),
                    onSelect: () => actions.onFallback(fallback ? null : id),
                  },
                  {
                    id: 'remove',
                    label: t('rows.remove'),
                    tone: 'critical',
                    disabled,
                    onSelect: () => actions.onRemove(slide),
                  },
                ]}
              />
            ) : null}
          </>
        );
      }}
      body={(id) => {
        const entry = known.get(id);
        if (entry === undefined) return null;
        const { slide, index } = entry;
        const state = view.slides[id];
        const site = state?.site ?? null;
        const on = state?.on ?? true;
        const broken = linkProblem(slide);
        // The switch acts on the published copy, so only its own link locks it, not the draft's.
        const locked = site === 'link-problem';
        // Its own state would let it show, but its marketing campaign does not run now.
        const campaigns = tools.campaignsOf(id);
        const couldShow = (site === 'live' || site === 'standby') && view.pausedAt === null;
        const byCampaign = couldShow && isHidden(campaigns);
        // A slide that waits (its dates, its offer or its campaign) is on, but not on the site now.
        const waiting =
          byCampaign ||
          site === 'scheduled' ||
          site === 'offer-waiting' ||
          site === 'offer-held' ||
          site === 'offer-ended';
        const showing = on && !locked && !waiting && view.pausedAt === null;
        const may = on ? gates.canPause : gates.canPublish;
        const live = published.get(id);
        return (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-1.5">
            <span className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-1.5">
              {site === null ? (
                <Badge tone="neutral">{t('site.new')}</Badge>
              ) : view.pausedAt === null ? (
                <Badge tone={TONES[site]}>{t(`site.${site}`)}</Badge>
              ) : (
                <Badge tone="attention">{t('site.paused')}</Badge>
              )}
              {broken === null ? null : <Badge tone="critical">{t(`link-short.${broken}`)}</Badge>}
              {broken === null && site === 'link-problem' ? (
                <span className="text-sm text-fg-muted">{t('rows.publish-fix')}</span>
              ) : null}
              {live !== undefined && !sameSlide(live, slide) ? (
                <Badge tone="attention">{t('rows.changed')}</Badge>
              ) : null}
              {document.fallbackSlideId === id ? (
                <Badge tone="neutral">{t('rows.fallback')}</Badge>
              ) : null}
            </span>
            {site === null ? null : (
              <span className="ms-auto inline-flex min-h-11 items-center gap-2 text-sm">
                <span
                  aria-hidden="true"
                  className={showing ? 'font-medium text-success-fg' : 'text-fg-muted'}
                >
                  {locked ? (
                    <span className="inline-flex items-center gap-1">
                      <Icon name="lock" className="size-4" />
                      {t('rows.locked')}
                    </span>
                  ) : (
                    t(!on ? 'rows.off' : showing ? 'rows.on' : 'rows.on-paused')
                  )}
                </span>
                <Switch
                  checked={on}
                  disabled={!may || locked || busy}
                  data-control="switch"
                  className={`${SWITCH_HIT_AREA} ${showing ? 'bg-success-fg!' : ''}`}
                  aria-label={t('rows.switch', { name: slideName(slide, index, t) })}
                  onCheckedChange={(next) => actions.onSwitch(slide, next)}
                />
              </span>
            )}
            {byCampaign || (couldShow && campaigns === 'failed') ? (
              <span className="flex basis-full flex-wrap items-center gap-x-2 gap-y-1">
                <HiddenByCampaignNote value={campaigns} zone={tools.zone} />
              </span>
            ) : null}
            {problem?.id === id ? (
              <p role="alert" className="m-0 basis-full text-sm text-critical-fg">
                {problem.text}
              </p>
            ) : null}
          </div>
        );
      }}
    />
  );
}
