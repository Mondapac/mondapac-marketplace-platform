'use client';

import { Banner, Button, Dialog, FOOD_FIELDS } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { preparePhoto } from './photo-prepare.ts';
import {
  labelApplication,
  labelProblemOf,
  type LabelApplication,
  type LabelDraft,
} from './read-food-label.ts';
import type { FormField } from './types.ts';

type Step =
  | { readonly kind: 'pick' }
  | { readonly kind: 'reading' }
  | { readonly kind: 'confirm'; readonly application: LabelApplication };

const labelOf = (map: Readonly<Record<string, string>>, locale: string, fallback: string) =>
  map[locale] ?? Object.values(map)[0] ?? fallback;

/**
 * "Read from label photo…" of the Food facts card (diet and allergen DA3 part 5b, ADR-0061): the
 * seller gives a photo of the printed label, the server reads it into a draft, and the dialog
 * shows what was read before anything touches the form. Nothing is saved here, diet ticks and
 * "Allergen statement complete" are never filled, and the seller keeps or changes every value.
 */
export function ReadFoodLabelDialog({
  foodFields,
  defaultLocale,
  csrfToken,
  current,
  onApply,
  onClose,
}: {
  readonly foodFields: readonly FormField[];
  readonly defaultLocale: string;
  readonly csrfToken: string;
  /** The allergens now on the form: a reading that names allergens replaces both lists. */
  readonly current: {
    readonly contains: readonly string[];
    readonly mayContain: readonly string[];
  };
  readonly onApply: (application: LabelApplication) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('catalog.edit.food-label');
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [problem, setProblem] = useState<string | null>(null);
  const reads = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  // Each step takes focus on its text, so a keyboard or screen reader user is not left on a control
  // that just left the page.
  useEffect(() => {
    if (step.kind !== 'pick' || problem !== null || reads.current > 0) body.current?.focus();
  }, [step.kind, problem]);

  async function read(file: File | undefined) {
    if (file === undefined || step.kind === 'reading') return;
    reads.current += 1;
    const mine = reads.current;
    setProblem(null);
    setStep({ kind: 'reading' });
    const prepared = await preparePhoto(file);
    if (mine !== reads.current) return;
    if (prepared.kind === 'refused') {
      setProblem(prepared.reason === 'too-large' ? 'too-large' : 'unreadable');
      setStep({ kind: 'pick' });
      return;
    }
    const result = await callApi<LabelDraft>(
      'POST',
      'catalog/seller/food-facts/label-read',
      { data: prepared.data },
      csrfToken,
    );
    // A reading still on its way when the dialog closed is dropped: nothing is applied after.
    if (mine !== reads.current) return;
    if (!result.ok) {
      setProblem(labelProblemOf(result.failure));
      setStep({ kind: 'pick' });
      return;
    }
    const application = labelApplication(result.body, foodFields);
    if (application === null) {
      setProblem('nothing');
      setStep({ kind: 'pick' });
      return;
    }
    setStep({ kind: 'confirm', application });
  }

  const close = () => {
    reads.current += 1;
    onClose();
  };
  const field = (code: string) => foodFields.find((item) => item.code === code);
  const allergenName = (code: string) =>
    labelOf(
      field(FOOD_FIELDS.contains)?.options.find((option) => option.code === code)?.labels ?? {},
      defaultLocale,
      code,
    );
  const names = (codes: readonly string[]) => codes.map(allergenName).join(', ');

  const confirming = step.kind === 'confirm';
  const reading = step.kind === 'reading';
  const summary = confirming ? step.application.summary : null;
  const unit = summary?.basis === 'per-100ml' ? 'mL' : 'g';
  const nowOnForm =
    current.contains.length + current.mayContain.length > 0
      ? t('current-allergens', {
          contains: current.contains.length === 0 ? t('no-allergen') : names(current.contains),
          mayContain:
            current.mayContain.length === 0 ? t('no-allergen') : names(current.mayContain),
        })
      : null;
  return (
    <Dialog
      open
      title={t('title')}
      onClose={close}
      actions={
        <>
          <Button
            variant="secondary"
            onClick={() => (confirming ? setStep({ kind: 'pick' }) : close())}
          >
            {confirming ? t('another') : t('cancel')}
          </Button>
          {confirming ? (
            <Button onClick={() => onApply(step.application)}>{t('use')}</Button>
          ) : null}
        </>
      }
    >
      {summary !== null ? (
        <div ref={body} tabIndex={-1} className="flex flex-col gap-3 outline-none">
          <p className="m-0 text-sm">{t('found')}</p>
          <dl className="m-0 flex flex-col gap-2 text-sm">
            <div>
              <dt className="font-medium">{t('contains')}</dt>
              <dd className="m-0">
                {summary.contains.length === 0 ? t('no-allergen') : names(summary.contains)}
              </dd>
            </div>
            <div>
              <dt className="font-medium">{t('may-contain')}</dt>
              <dd className="m-0">
                {summary.mayContain.length === 0 ? t('no-allergen') : names(summary.mayContain)}
              </dd>
            </div>
            {summary.ingredients === null ? null : (
              <div>
                <dt className="font-medium">{t('ingredients')}</dt>
                <dd className="m-0 line-clamp-4 wrap-anywhere">{summary.ingredients}</dd>
              </div>
            )}
            {summary.basis === null ? null : (
              <div>
                <dt className="font-medium">{t('nutrition')}</dt>
                <dd className="m-0">
                  {t('nutrition-rows', { count: summary.nutritionRows, unit })}
                </dd>
              </div>
            )}
            {summary.servingSize === null ? null : (
              <div>
                <dt className="font-medium">{t('serving')}</dt>
                <dd className="m-0" dir="ltr">
                  {summary.servingSize} {unit}
                </dd>
              </div>
            )}
          </dl>
          {summary.allergensReplaced ? (
            nowOnForm === null ? null : (
              <Banner tone="attention">
                {t('replaces')} {nowOnForm}
              </Banner>
            )
          ) : (
            <p className="m-0 text-sm text-fg-muted">{t('allergens-kept')}</p>
          )}
          <Banner tone="attention">{t('check')}</Banner>
          <p className="m-0 text-sm text-fg-muted">{t('not-filled')}</p>
        </div>
      ) : (
        <div ref={body} tabIndex={-1} className="flex flex-col gap-3 outline-none">
          <p className="m-0 text-sm text-fg-secondary">{t('intro')}</p>
          <p className="m-0 text-sm text-fg-muted">{t('privacy')}</p>
          {problem === null ? null : (
            <div role="alert">
              <Banner tone="critical">{t(`error.${problem}`)}</Banner>
            </div>
          )}
          <div>
            <input
              id="food-label-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="peer sr-only"
              aria-disabled={reading ? true : undefined}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void read(file);
              }}
            />
            <label
              htmlFor="food-label-photo"
              className={`inline-flex h-(--mp-size-control) items-center justify-center rounded-md border border-line-control bg-surface px-4 font-medium text-fg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus ${
                reading ? 'cursor-not-allowed text-fg-muted' : 'cursor-pointer hover:bg-muted'
              }`}
            >
              {reading ? t('reading') : t('choose')}
            </label>
          </div>
          <p className="m-0 text-sm text-fg-muted" role="status">
            {reading ? t('reading-help') : ''}
          </p>
        </div>
      )}
    </Dialog>
  );
}
