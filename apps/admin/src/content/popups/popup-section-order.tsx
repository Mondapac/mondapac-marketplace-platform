'use client';

import { Badge, Banner, Button } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { EditorCard, type PopupSectionProps } from './popup-fields.tsx';
import { sameForm, type PopupFormState } from './popup-form.ts';
import { PopupStatusBadge } from './popup-labels.tsx';
import {
  overlapsPath,
  popupPath,
  type PopupOverlapItem,
  type PopupOverlaps,
} from './popup-types.ts';

/** How many of the others come before the popup at this priority; they are in buyers' order. */
export function placeAt(items: readonly PopupOverlapItem[], priority: number): number {
  const behind = items.findIndex((item) => item.before !== null && priority >= item.before);
  return behind === -1 ? items.length : behind;
}

/** Whether the pages, devices, areas or dates differ from what was compared: the saved version. */
const placementChanged = (form: PopupFormState, baseline: PopupFormState): boolean =>
  !sameForm(
    {
      ...baseline,
      devices: form.devices,
      areas: form.areas,
      pages: form.pages,
      startsAt: form.startsAt,
      endsAt: form.endsAt,
      noEnd: form.noEnd,
    },
    baseline,
  );

interface Loaded {
  readonly key: string;
  readonly answer: PopupOverlaps | null;
}

/**
 * "Order" (popup upgrade PR 3.4): the live and scheduled popups a buyer could meet together with
 * this one, in the order buyers get them. Moving only gives this popup's draft the nearest priority
 * that passes its neighbour; the API says which one that is, and no other popup is ever changed.
 */
export function PopupOrderSection({
  form,
  baseline,
  errorOf,
  change,
  popupId,
  revision,
  zone,
  disabled,
}: PopupSectionProps & {
  /** Null for a popup that was never saved: there is nothing to compare yet. */
  readonly popupId: string | null;
  /** Changes when the saved popup does, so its order is read again. */
  readonly revision: string;
  readonly zone: string;
  readonly disabled: boolean;
}) {
  const t = useTranslations('content.popups.editor');
  const locale = useLocale();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [said, setSaid] = useState('');
  const key = `${popupId}|${revision}|${attempt}`;
  useEffect(() => {
    if (popupId === null) return;
    let current = true;
    void callApi<PopupOverlaps>('GET', overlapsPath(popupId)).then((result) => {
      if (current) setLoaded({ key, answer: result.ok ? result.body : null });
    });
    return () => {
      current = false;
    };
  }, [popupId, key]);

  // The row moves in the list, and its buttons with it: the one that was pressed keeps the focus.
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  const pressed = useRef<'up' | 'down' | null>(null);
  useEffect(() => {
    if (pressed.current === null) return;
    (pressed.current === 'up' ? up : down).current?.focus();
    pressed.current = null;
  }, [form.priority]);

  const loading = popupId !== null && loaded?.key !== key;
  const answer = loading ? null : (loaded?.answer ?? null);
  const items = answer?.items ?? [];
  const place = placeAt(items, Number(form.priority));
  const above = items[place - 1];
  const below = items[place];
  const upTo = above?.before ?? null;
  const downTo = below?.after ?? null;
  // Said beside the buttons: the other popup already has the last number there is.
  const bound =
    above !== undefined && upTo === null
      ? 'order-top'
      : below !== undefined && downTo === null
        ? 'order-bottom'
        : null;

  function move(direction: 'up' | 'down', priority: number | null) {
    if (priority === null) return;
    pressed.current = direction;
    change({ priority: String(priority) }, 'priority');
    setSaid(t('order-moved', { place: placeAt(items, priority) + 1, count: items.length + 1 }));
  }

  const dates = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: zone });
  // The end is the first moment it is not shown: midnight belongs to the day before.
  const spanOf = (item: PopupOverlapItem) =>
    item.noEnd === true
      ? t('order-no-end', { from: dates.format(new Date(item.startsAt)) })
      : dates.formatRange(new Date(item.startsAt), new Date(Date.parse(item.endsAt) - 1));
  const pageOf = (page: PopupOverlapItem['pages'][number]) =>
    page.name === null
      ? t(`order-page.${page.scope}`)
      : page.includeSubcategories
        ? t('order-page-below', { name: page.name })
        : page.name;

  const self = (
    <li
      key="self"
      className="flex flex-col gap-2 rounded-md border border-accent bg-selected p-3 sm:flex-row sm:items-center"
    >
      <Place n={place + 1} />
      <span className="min-w-0 flex-1 text-sm font-medium">{t('order-self')}</span>
      {disabled ? null : (
        <span className="flex flex-wrap gap-2">
          <Button
            ref={up}
            size="sm"
            variant="secondary"
            softDisabled={upTo === null}
            aria-describedby={bound === 'order-top' ? 'popup-order-bound' : undefined}
            onClick={() => move('up', upTo)}
          >
            {t('order-up')}
          </Button>
          <Button
            ref={down}
            size="sm"
            variant="secondary"
            softDisabled={downTo === null}
            aria-describedby={bound === 'order-bottom' ? 'popup-order-bound' : undefined}
            onClick={() => move('down', downTo)}
          >
            {t('order-down')}
          </Button>
        </span>
      )}
    </li>
  );
  const rows = items.map((item, index) => (
    <li
      key={item.id}
      className="flex flex-col gap-2 rounded-md border border-line p-3 sm:flex-row sm:items-start"
    >
      <Place n={index + (index < place ? 1 : 2)} />
      <span className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <span className="flex flex-wrap items-center gap-2">
          <a
            href={popupPath(item.id)}
            className="font-medium wrap-anywhere text-link underline-offset-2 hover:underline"
          >
            {item.internalName}
          </a>
          <PopupStatusBadge status={item.status} />
        </span>
        <span className="wrap-anywhere text-fg-muted">
          {t('order-where', {
            pages: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
              item.pages.map(pageOf),
            ),
            dates: spanOf(item),
            devices: t(`device.${item.devices}`),
          })}
        </span>
      </span>
    </li>
  ));

  const problem = errorOf('priority');
  return (
    <EditorCard section="order" title={t('section.order')} intro={t('order-intro')}>
      {problem === undefined ? null : <Banner tone="critical">{problem}</Banner>}
      {popupId === null ? (
        <p className="m-0 text-sm text-fg-muted">{t('order-new')}</p>
      ) : loading ? (
        <p role="status" className="m-0 text-sm text-fg-muted">
          {t('order-loading')}
        </p>
      ) : answer === null ? (
        <Banner tone="attention">
          <span className="flex flex-wrap items-center gap-3">
            {t('order-unavailable')}
            <Button variant="secondary" size="sm" onClick={() => setAttempt(attempt + 1)}>
              {t('order-retry')}
            </Button>
          </span>
        </Banner>
      ) : (
        <>
          {placementChanged(form, baseline) ? (
            <p className="m-0 text-sm text-attention-fg">{t('order-stale')}</p>
          ) : null}
          {items.length === 0 ? (
            <p className="m-0 text-sm text-fg-muted">{t('order-alone')}</p>
          ) : (
            <>
              <ol className="m-0 flex list-none flex-col gap-2 p-0">
                {rows.toSpliced(place, 0, self)}
              </ol>
              {bound === null || disabled ? null : (
                <p id="popup-order-bound" className="m-0 text-sm text-fg-muted">
                  {t(bound)}
                </p>
              )}
              <p className="m-0 text-sm text-fg-muted">{t('order-note')}</p>
            </>
          )}
          {answer.complete === false ? (
            <p className="m-0 text-sm text-attention-fg">{t('order-incomplete')}</p>
          ) : null}
        </>
      )}
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </EditorCard>
  );
}

const Place = ({ n }: { readonly n: number }) => (
  <span className="shrink-0">
    <Badge tone="neutral">{n}</Badge>
  </span>
);
