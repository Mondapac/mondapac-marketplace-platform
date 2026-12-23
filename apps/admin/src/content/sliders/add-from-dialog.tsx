'use client';

import { Banner, Button, CheckboxRow, Dialog, ListThumb, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { copyOfSlide } from './slider-document.ts';
import { slideName, type SliderTools } from './slider-tools.ts';
import {
  SLIDERS_API_PATH,
  sliderApiPath,
  type Slide,
  type SliderList,
  type SliderRow,
  type SliderView,
} from './slider-types.ts';

type Load<T> =
  { readonly state: 'loading' | 'failed' } | { readonly state: 'ready'; readonly value: T };

/** Copies chosen slides of another slider into this draft. A copy is a slide of its own. */
export function AddFromDialog({
  sliderId,
  room,
  tools,
  onAdd,
  onClose,
}: {
  /** This slider, which is not offered. */
  readonly sliderId: string;
  /** How many slides the draft may still take. */
  readonly room: number;
  readonly tools: SliderTools;
  readonly onAdd: (slides: readonly Slide[]) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.sliders');
  const [sliders, setSliders] = useState<Load<readonly SliderRow[]>>({ state: 'loading' });
  const [from, setFrom] = useState('');
  const [slides, setSlides] = useState<Load<readonly Slide[]>>({ state: 'loading' });
  const [chosen, setChosen] = useState<readonly string[]>([]);

  useEffect(() => {
    let live = true;
    void callApi<SliderList>('GET', SLIDERS_API_PATH).then((read) => {
      if (!live) return;
      if (!read.ok) {
        setSliders({ state: 'failed' });
        return;
      }
      const value = read.body.items.filter((row) => row.id !== sliderId && row.slides.total > 0);
      setSliders({ state: 'ready', value });
      setFrom(value[0]?.id ?? '');
    });
    return () => {
      live = false;
    };
  }, [sliderId]);

  useEffect(() => {
    if (from === '') return;
    let live = true;
    setSlides({ state: 'loading' });
    setChosen([]);
    void callApi<SliderView>('GET', sliderApiPath(from)).then((read) => {
      if (!live) return;
      setSlides(
        read.ok ? { state: 'ready', value: read.body.draft.document.slides } : { state: 'failed' },
      );
    });
    return () => {
      live = false;
    };
  }, [from]);

  const failed = sliders.state === 'failed' || (from !== '' && slides.state === 'failed');
  const none = sliders.state === 'ready' && sliders.value.length === 0;
  const over = chosen.length > room;
  return (
    <Dialog
      open
      title={t('add-from.title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            disabled={chosen.length === 0 || over || slides.state !== 'ready'}
            onClick={() => {
              if (slides.state !== 'ready') return;
              onAdd(slides.value.filter(({ id }) => chosen.includes(id)).map(copyOfSlide));
            }}
          >
            {t('add-from.confirm', { count: chosen.length })}
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        {failed ? <Banner tone="critical">{t('add-from.failed')}</Banner> : null}
        {none ? <p className="m-0 text-fg-muted">{t('add-from.none')}</p> : null}
        {sliders.state === 'ready' && !none ? (
          <Select
            label={t('add-from.slider')}
            value={from}
            options={sliders.value.map(({ id, name }) => ({ value: id, label: name }))}
            onChange={(event) => setFrom(event.target.value)}
          />
        ) : null}
        {sliders.state === 'loading' || (from !== '' && slides.state === 'loading') ? (
          <p role="status" className="m-0 text-fg-muted">
            {t('add-from.loading')}
          </p>
        ) : null}
        {from !== '' && slides.state === 'ready' ? (
          <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
            <legend className="mb-1 p-0 text-sm font-medium">{t('add-from.slides')}</legend>
            {slides.value.map((slide, index) => (
              <div key={slide.id} className="flex min-w-0 items-center gap-3">
                <ListThumb
                  src={slide.picture === null ? null : tools.pictureUrl(slide.picture.ref)}
                />
                <div className="min-w-0 flex-1">
                  <CheckboxRow
                    label={slideName(slide, index, t)}
                    checked={chosen.includes(slide.id)}
                    onChange={(event) =>
                      setChosen((now) =>
                        event.target.checked
                          ? [...now, slide.id]
                          : now.filter((id) => id !== slide.id),
                      )
                    }
                  />
                </div>
              </div>
            ))}
          </fieldset>
        ) : null}
        {over ? (
          <p role="alert" className="m-0 text-sm text-critical-fg">
            {t('add-from.room', { max: room })}
          </p>
        ) : null}
        <p className="m-0 text-sm text-fg-muted">{t('add-from.help')}</p>
      </div>
    </Dialog>
  );
}
