'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { SLIDERS_API_PATH, SLIDERS_PATH, type SliderView } from '../sliders/slider-types.ts';
import { lostLinks, sliderNameOf, tileCount, tilesStart } from './convert-tiles.ts';
import type { PageDetail, Placement } from './page-types.ts';
import { MAX_SLIDERS_PER_PAGE, sliderIdsOf } from './slider-info.ts';
import { newSwapProgress, swapModule, type SwapProgress, type SwapStep } from './swap-module.ts';
import type { usePageCommand } from './use-page-command.ts';

type Step = 'create' | SwapStep;

/**
 * Convert a Tiles row into a slider (slider PR 2.3): a draft Cards slider, one card per tile, takes
 * the row's place in the page draft. Buyers see no change until the slider and the page are both
 * published. The steps run one after another; if one fails the earlier ones stay (a draft slider,
 * or both modules on the page) and the dialog says which step stopped. A tile whose link is not a
 * page of this site becomes a card without a link: the dialog says how many before it opens the
 * slider.
 */
export function ConvertToSliderDialog({
  page,
  pageRef,
  slot,
  placement,
  moduleName,
  csrfToken,
  command,
  onPage,
  onClose,
}: {
  readonly page: PageDetail;
  readonly pageRef: string;
  readonly slot: string;
  readonly placement: Placement;
  /** What the module is called in the editor, for the new slider's name. */
  readonly moduleName: string;
  readonly csrfToken: string;
  readonly command: ReturnType<typeof usePageCommand>;
  readonly onPage: (page: PageDetail) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.pages.editor.convert-slider');
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<Step | null>(null);
  /** Set once the swap is done and some cards lost their link: the admin opens the slider. */
  const [done, setDone] = useState<{ readonly sliderId: string; readonly lost: number } | null>(
    null,
  );
  const inFlight = useRef(false);
  /** What the tries so far have done, so another try carries on and makes nothing twice. */
  const progress = useRef<{ slider: SliderView | null; swap: SwapProgress }>({
    slider: null,
    swap: newSwapProgress(),
  });
  const latestPage = useRef(page);
  latestPage.current = page;
  // A page holds at most six sliders; the row is kept until one is removed.
  const full = progress.current.slider === null && sliderIdsOf(page).length >= MAX_SLIDERS_PER_PAGE;

  const cards = tileCount(placement);
  const open = (sliderId: string) => router.push(`${SLIDERS_PATH}/${sliderId}`);

  async function convert() {
    if (inFlight.current || full) return;
    inFlight.current = true;
    setPending(true);
    setFailed(null);
    const kept = progress.current;
    const fail = (step: Step) => {
      setFailed(step);
      setPending(false);
      inFlight.current = false;
    };
    if (kept.slider === null) {
      const created = await callApi<SliderView>(
        'POST',
        SLIDERS_API_PATH,
        { name: sliderNameOf(page.title, moduleName), start: tilesStart(placement) },
        csrfToken,
      );
      if (!created.ok) return fail('create');
      // Kept at once, so another try never makes a second slider.
      kept.slider = created.body;
    }
    const slider = kept.slider;
    const step = await swapModule({
      page: latestPage.current,
      pageRef,
      slot,
      placement,
      body: { module: 'slider', config: { sliderId: slider.id } },
      holds: (entry) => entry.module === 'slider' && entry.config.sliderId === slider.id,
      command,
      onPage,
      progress: kept.swap,
    });
    if (step !== null) return fail(step);
    const lost = lostLinks(placement, slider.draft.document.slides);
    if (lost > 0) {
      // The page is done; the dialog stays so the admin reads which cards need a link.
      setPending(false);
      setDone({ sliderId: slider.id, lost });
      return;
    }
    open(slider.id);
  }

  return (
    <Dialog
      open
      title={done === null ? t('title', { name: moduleName }) : t('done-title')}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        done === null ? (
          <>
            <Button variant="secondary" disabled={pending} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button loading={pending} disabled={full} onClick={() => void convert()}>
              {t('action')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t('stay')}
            </Button>
            <Button onClick={() => open(done.sliderId)}>{t('open')}</Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {done === null ? (
          <>
            <p className="m-0">{t('body')}</p>
            <p className="m-0 text-sm text-fg-muted">{t('links')}</p>
            <p className="m-0 text-sm text-fg-muted">{t('note')}</p>
            {cards < 3 ? <Banner tone="info">{t('few', { count: cards })}</Banner> : null}
            {full ? <Banner tone="info">{t('full', { max: MAX_SLIDERS_PER_PAGE })}</Banner> : null}
            {failed === null ? null : <Banner tone="critical">{t(`failed.${failed}`)}</Banner>}
          </>
        ) : (
          <Banner tone="attention">{t('lost', { count: done.lost })}</Banner>
        )}
      </div>
    </Dialog>
  );
}
