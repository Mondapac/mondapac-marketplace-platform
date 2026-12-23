'use client';

import { Banner, Button, Dialog, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import {
  PAGES_API_PATH,
  isReadOnlyPage,
  pageApiPath,
  pagePath,
  pageRef,
  slotModulesPath,
  type PageDetail,
  type PageList,
  type PageSummary,
} from '../pages/page-types.ts';
import {
  CATEGORY_ONLY_SLOTS,
  MAX_SHOWCASES_PER_PAGE,
  showcaseModuleBody,
  type ShowcaseContent,
} from './showcase-types.ts';

type Load = 'loading' | 'ready' | 'failed';

/** The slots of a page that take a showcase module and are not filled by the app. */
const showcaseSlots = (page: PageDetail) =>
  page.slots.filter((slot) => slot.kind !== 'fixed' && slot.modules.includes('showcase'));

/** Whether a slot takes this kind of showcase (the category strip takes category showcases only). */
export const fitsKind = (slotKey: string, content: ShowcaseContent): boolean =>
  content === 'category' || !CATEGORY_ONLY_SLOTS.includes(slotKey);

const hasRoom = (page: PageDetail, slot: PageDetail['slots'][number]): boolean =>
  (page.draft.placements[slot.key] ?? []).length < slot.max;

/** The showcase is in this page's draft already (any slot). */
const alreadyOn = (page: PageDetail, showcaseId: string): boolean =>
  Object.values(page.draft.placements)
    .flat()
    .some(
      (placement) => placement.module === 'showcase' && placement.config.showcaseId === showcaseId,
    );

const countOnPage = (page: PageDetail): number =>
  Object.values(page.draft.placements)
    .flat()
    .filter((placement) => placement.module === 'showcase').length;

export type Failure = {
  readonly status: number;
  readonly code: string;
  readonly details?: {
    readonly fields?: readonly { readonly path: string; readonly code: string }[];
  };
};

/** The reason the API gave for refusing, as the key of its words. */
export function problemOf(failure: Failure): string {
  const fields = failure.details?.fields ?? [];
  const field = (code: string) => fields.some((one) => one.code === code);
  if (failure.code === 'network') return 'network';
  if (field('needs-category-showcase')) return 'category-only';
  if (field('needs-product-page')) return 'product-only';
  if (field('already-on-page')) return 'on-page';
  if (field('archived') || field('not-found')) return 'gone';
  if (
    field('too-many-showcases') ||
    field('too-many-sliders') ||
    failure.code === 'storefront.page-showcases-full' ||
    failure.code === 'storefront.page-sliders-full'
  ) {
    return 'limit';
  }
  if (failure.code === 'storefront.slot-full') return 'slot-full';
  if (
    failure.code === 'storefront.slot-not-found' ||
    failure.code === 'storefront.page-not-found'
  ) {
    return 'changed';
  }
  if (failure.code === 'storefront.page-archived' || failure.code === 'storefront.page-locked') {
    return 'page-closed';
  }
  if (failure.status === 403) return 'denied';
  if (failure.status === 409) return 'changed';
  return 'generic';
}

/**
 * Add this showcase to a page's draft: pick the page, then the slot. The page then shows it once
 * the page is published (the page editor does that). A page holds at most eight showcases, and a
 * slot takes only what its template allows (the API checks both).
 */
export function ShowcaseAddToPageDialog({
  showcase,
  csrfToken,
  onClose,
}: {
  readonly showcase: {
    readonly id: string;
    readonly name: string;
    readonly content: ShowcaseContent;
  };
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.showcases.add-to-page');
  const slotNames = useTranslations('content.pages.editor.slot');
  const [load, setLoad] = useState<Load>('loading');
  const [pages, setPages] = useState<readonly PageSummary[]>([]);
  const [pageKey, setPageKey] = useState('');
  const [detail, setDetail] = useState<PageDetail | null>(null);
  const [detailLoad, setDetailLoad] = useState<Load>('ready');
  const [slot, setSlot] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [addedTo, setAddedTo] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    let current = true;
    void callApi<PageList>('GET', PAGES_API_PATH).then((result) => {
      if (!current) return;
      if (!result.ok) {
        setLoad('failed');
        return;
      }
      setPages(
        result.body.pages.filter(
          (page) =>
            pageRef(page) !== null &&
            page.editLevel !== 'navigation' &&
            !isReadOnlyPage(page, true),
        ),
      );
      setLoad('ready');
    });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    setDetail(null);
    setSlot('');
    if (pageKey === '') return;
    let current = true;
    setDetailLoad('loading');
    void callApi<PageDetail>('GET', pageApiPath(pageKey)).then((result) => {
      if (!current) return;
      if (!result.ok) {
        setDetailLoad('failed');
        return;
      }
      setDetail(result.body);
      setDetailLoad('ready');
      // The place to put it: the first one that takes this kind and has room.
      const first = showcaseSlots(result.body).find(
        (entry) => fitsKind(entry.key, showcase.content) && hasRoom(result.body, entry),
      );
      if (first !== undefined) setSlot(first.key);
    });
    return () => {
      current = false;
    };
  }, [pageKey]);

  const allSlots = detail === null ? [] : showcaseSlots(detail);
  const slots =
    detail === null
      ? []
      : allSlots.filter((entry) => fitsKind(entry.key, showcase.content) && hasRoom(detail, entry));
  // Why no place is offered, for a page that has showcase places at all.
  const noPlaceReason =
    detail === null || allSlots.length === 0 || slots.length > 0
      ? null
      : allSlots.every((entry) => !fitsKind(entry.key, showcase.content))
        ? 'no-slot-kind'
        : 'no-slot-room';
  const full = detail !== null && countOnPage(detail) >= MAX_SHOWCASES_PER_PAGE;
  const duplicate = detail !== null && alreadyOn(detail, showcase.id);

  async function add() {
    if (inFlight.current || pageKey === '' || slot === '' || duplicate || full) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<PageDetail>(
      'POST',
      slotModulesPath(pageKey, slot),
      showcaseModuleBody(showcase.id),
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (result.ok) {
      setAddedTo(pageKey);
      return;
    }
    setProblem(t(`problem.${problemOf(result.failure)}`));
  }

  return (
    <Dialog
      open
      title={t('title', { name: showcase.name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        addedTo === null ? (
          <>
            <Button variant="secondary" disabled={pending} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button
              loading={pending}
              disabled={
                pageKey === '' || slot === '' || full || duplicate || detailLoad !== 'ready'
              }
              onClick={() => void add()}
            >
              {t('add')}
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>{t('done')}</Button>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {addedTo !== null ? (
          <Banner tone="success">
            {t('added')}{' '}
            <Link href={pagePath(addedTo)} className="text-link underline">
              {t('open-page')}
            </Link>
          </Banner>
        ) : load === 'loading' ? (
          <p className="m-0 text-sm text-fg-muted">{t('loading')}</p>
        ) : load === 'failed' ? (
          <Banner tone="critical">{t('load-failed')}</Banner>
        ) : (
          <>
            <p className="m-0 text-sm text-fg-muted">{t('note')}</p>
            <Select
              label={t('page')}
              value={pageKey}
              placeholder={t('choose-page')}
              options={pages.map((page) => ({
                value: pageRef(page) ?? '',
                label: `${page.title} (${page.path})`,
              }))}
              onChange={(event) => setPageKey(event.target.value)}
            />
            {detailLoad === 'failed' ? <Banner tone="critical">{t('load-failed')}</Banner> : null}
            {detail !== null && allSlots.length === 0 ? (
              <Banner tone="info">{t('no-slot')}</Banner>
            ) : null}
            {noPlaceReason === null ? null : <Banner tone="info">{t(noPlaceReason)}</Banner>}
            {slots.length > 0 ? (
              <Select
                label={t('slot')}
                value={slot}
                placeholder={t('choose-slot')}
                options={slots.map((entry) => ({
                  value: entry.key,
                  label: slotNames.has(entry.key) ? slotNames(entry.key) : entry.key,
                }))}
                onChange={(event) => setSlot(event.target.value)}
              />
            ) : null}
            {duplicate ? <Banner tone="info">{t('duplicate')}</Banner> : null}
            {full ? (
              <Banner tone="info">{t('full', { max: MAX_SHOWCASES_PER_PAGE })}</Banner>
            ) : null}
            {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
          </>
        )}
      </div>
    </Dialog>
  );
}
