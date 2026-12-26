'use client';

import { Banner, Button, Dialog, RadioGroup, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { partsText } from '../../shared/intl.ts';
import { problemOf } from '../showcases/showcase-add-to-page.tsx';
import { slotModulesPath, type PageDetail } from './page-types.ts';
import {
  MAX_SLIDERS_PER_PAGE,
  readSliders,
  sliderIdsOf,
  sliderInfoOf,
  type SliderListItem,
} from './slider-info.ts';
import { useSliderFacts } from './slider-labels.tsx';
import type { usePageCommand } from './use-page-command.ts';

/**
 * "Add module" › Slider: pick one of the library. A slider already on the page is listed but cannot
 * be chosen; the API checks every rule again. A new one is made in CMS › Sliders.
 */
export function SliderPickerDialog({
  page,
  pageRef,
  slot,
  slotLabel,
  command,
  onPage,
  onClose,
}: {
  readonly page: PageDetail;
  readonly pageRef: string;
  readonly slot: string;
  readonly slotLabel: string;
  readonly command: ReturnType<typeof usePageCommand>;
  readonly onPage: (page: PageDetail) => void;
  readonly onClose: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('content.pages.editor.slider-picker');
  const row = useTranslations('content.pages.editor.slider-row');
  const status = useTranslations('content.pages.editor.slider-status');
  const facts = useSliderFacts();
  /** null: still reading. */
  const [items, setItems] = useState<readonly SliderListItem[] | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const onThisPage = new Set(sliderIdsOf(page));
  const full = onThisPage.size >= MAX_SLIDERS_PER_PAGE;

  useEffect(() => {
    let current = true;
    setItems(null);
    void readSliders().then((read) => {
      if (current) setItems(read ?? 'failed');
    });
    return () => {
      current = false;
    };
  }, [attempt]);

  const library = Array.isArray(items) ? (items as readonly SliderListItem[]) : [];
  const options = library
    .filter((item) => item.name.toLowerCase().includes(search.trim().toLowerCase()))
    .map((item) => {
      const info = sliderInfoOf(item);
      const taken = onThisPage.has(item.id);
      return {
        value: item.id,
        label:
          info.status === null ? item.name : partsText([item.name, status(info.status)], locale),
        help: partsText(
          [
            taken ? t('on-page') : null,
            facts(info),
            info.reason === null ? null : row(`not-shown.${info.reason}`),
          ]
            .filter((part) => part !== null)
            .filter((part) => part !== ''),
          locale,
        ),
        disabled: taken,
      };
    });

  // A choice that a search has hidden, or that cannot be chosen, is not added.
  const option = options.find((one) => one.value === chosen);
  const canAdd = option !== undefined && !option.disabled && !full && !pending;

  async function add() {
    if (inFlight.current || !canAdd) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await command.run('POST', slotModulesPath(pageRef, slot), {
      module: 'slider',
      config: { sliderId: chosen },
    });
    inFlight.current = false;
    setPending(false);
    if (result === null) return;
    if (!result.ok) {
      const { status: code, fields, ...rest } = result.problem;
      setProblem(t(`problem.${problemOf({ ...rest, status: code, details: { fields } })}`));
      return;
    }
    onPage(result.page);
    onClose();
  }

  return (
    <Dialog
      open
      title={t('title', { slot: slotLabel })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={pending} disabled={!canAdd} onClick={() => void add()}>
            {t('add')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {full ? <Banner tone="info">{t('full', { max: MAX_SLIDERS_PER_PAGE })}</Banner> : null}
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        {items === null ? (
          <p className="m-0 text-sm text-fg-muted">{t('loading')}</p>
        ) : items === 'failed' ? (
          <div className="flex flex-col items-start gap-2">
            <Banner tone="critical">{t('load-failed')}</Banner>
            <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              {t('try-again')}
            </Button>
          </div>
        ) : library.length === 0 ? (
          <p className="m-0 text-sm text-fg-muted">{t('empty')}</p>
        ) : (
          <>
            <TextField
              label={t('search')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {options.length === 0 ? (
              <p className="m-0 text-sm text-fg-muted">{t('no-match')}</p>
            ) : (
              <RadioGroup
                legend={t('legend')}
                name="slider-picker"
                value={chosen}
                options={options}
                disabled={pending}
                onChange={setChosen}
              />
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
