'use client';

import { useTranslations } from 'next-intl';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import type { ProductVariantType } from '../storefront/types.ts';
import { variantOfChoice } from '../storefront/variants.ts';
import { useSelected } from './selected-offer.tsx';

/** One entry of a radio group: a Variant, or an option of one variant type. */
interface Choice {
  readonly id: string;
  readonly label: string;
  readonly swatch?: string | undefined;
  /** Why it cannot be bought as things stand ("Out of stock"); absent when it can. */
  readonly mark?: string | undefined;
  /** False when it cannot be chosen either. */
  readonly choosable: boolean;
}

/**
 * The Variant picker of the buy box. With variant types it is one choice per type (size, colour),
 * shown as an admin set it: buttons, colour swatches or a dropdown. Without them it is one list of
 * the Variants by label. Nothing shows for a product with one Variant.
 *
 * An option that is out of stock, or does not exist with the other options chosen, says so. With
 * one choice it cannot be chosen (the one the page opened on stays chosen even then, so the buy
 * button says why it is off). With two it can: the other choice may have to change first, so
 * locking it could leave a Variant nobody can reach. The page never changes the other choice
 * itself; it says the pair is not available and waits.
 */
export function VariantPicker() {
  const t = useTranslations('product');
  const { product, variant, select, unavailable } = useSelected();
  const { variants, variantTypes } = product;
  if (variants === undefined || variant === undefined) return null;
  if (variantTypes === undefined) {
    return (
      <div className="vpick">
        <RadioChoice
          title={t('variant-choose')}
          chosen={variant.id}
          choices={variants.map((v, index) => ({
            id: v.id,
            label: v.label ?? t('variant-n', { n: index + 1 }),
            mark: v.inStock ? undefined : t('out-of-stock'),
            choosable: v.inStock,
          }))}
          onChoose={select}
        />
      </div>
    );
  }
  return (
    <div className="vpick">
      {variantTypes.map((type, index) => (
        <TypeChoice key={type.code} type={type} index={index} alone={variantTypes.length === 1} />
      ))}
      {variantTypes.length === 1 ? null : (
        <p className="vpick-note" role="status">
          {unavailable ? t('variant-unavailable-note') : null}
        </p>
      )}
    </div>
  );
}

function TypeChoice({
  type,
  index,
  alone,
}: {
  readonly type: ProductVariantType;
  readonly index: number;
  /** True when this is the product's only choice. */
  readonly alone: boolean;
}) {
  const t = useTranslations('product');
  const { product, choice, choose } = useSelected();
  const choices = type.options.map((option): Choice => {
    const match = variantOfChoice(
      product.variants ?? [],
      choice.map((code, i) => (i === index ? option.code : code)),
    );
    return {
      id: option.code,
      label: option.label,
      swatch: type.displayStyle === 'swatches' ? option.swatch : undefined,
      mark:
        match === undefined
          ? t('variant-unavailable')
          : match.inStock
            ? undefined
            : t('out-of-stock'),
      choosable: !alone || match?.inStock === true,
    };
  });
  const chosen = choice[index]!;
  const onChoose = (id: string) => choose(index, id);
  const Shape = type.displayStyle === 'dropdown' ? DropdownChoice : RadioChoice;
  return <Shape title={type.name} chosen={chosen} choices={choices} onChoose={onChoose} />;
}

interface ChoiceProps {
  readonly title: string;
  readonly chosen: string;
  readonly choices: readonly Choice[];
  readonly onChoose: (id: string) => void;
}

/** Buttons or swatches: one radio group (arrow keys move and choose, Tab enters and leaves it). */
function RadioChoice({ title, chosen, choices, onChoose }: ChoiceProps) {
  const group = useRef<HTMLDivElement>(null);
  const titleId = useId();

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const rtl = group.current !== null && getComputedStyle(group.current).direction === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    const step =
      event.key === forward || event.key === 'ArrowDown'
        ? 1
        : event.key === back || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const here = choices.findIndex((c) => c.id === chosen);
    for (let i = 1; i < choices.length; i++) {
      const next = choices[(here + step * i + choices.length * i) % choices.length]!;
      if (next.choosable) {
        onChoose(next.id);
        group.current?.querySelector<HTMLElement>(`[data-variant="${next.id}"]`)?.focus();
        return;
      }
    }
  }

  return (
    <ChoiceBox title={title} titleId={titleId}>
      <div
        ref={group}
        className="vpick-row"
        role="radiogroup"
        aria-labelledby={titleId}
        onKeyDown={move}
      >
        {choices.map((c) => {
          const checked = c.id === chosen;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              data-variant={c.id}
              className={`vpick-opt${checked ? ' on' : ''}${c.mark === undefined ? '' : ' vpick-off'}${
                c.choosable ? ' vpick-can' : ''
              }`}
              aria-checked={checked}
              aria-disabled={!c.choosable && !checked ? true : undefined}
              tabIndex={checked ? 0 : -1}
              onClick={() => {
                if (c.choosable || checked) onChoose(c.id);
              }}
            >
              <span className={c.swatch === undefined ? undefined : 'vpick-name'}>
                {c.swatch === undefined ? null : (
                  <i className="vpick-dot" aria-hidden="true" style={{ background: c.swatch }} />
                )}
                <bdi>{c.label}</bdi>
              </span>
              {c.mark === undefined ? null : ' '}
              {c.mark === undefined ? null : <small>{c.mark}</small>}
            </button>
          );
        })}
      </div>
    </ChoiceBox>
  );
}

function DropdownChoice({ title, chosen, choices, onChoose }: ChoiceProps) {
  const t = useTranslations('product');
  const id = useId();
  return (
    <ChoiceBox title={<label htmlFor={id}>{title}</label>}>
      <div className="vpick-sel">
        <select id={id} value={chosen} onChange={(event) => onChoose(event.target.value)}>
          {choices.map((c) => (
            <option key={c.id} value={c.id} disabled={!c.choosable && c.id !== chosen}>
              {c.mark === undefined
                ? c.label
                : t('variant-marked', { label: c.label, mark: c.mark })}
            </option>
          ))}
        </select>
        <Icon name="chevd" />
      </div>
    </ChoiceBox>
  );
}

function ChoiceBox({
  title,
  titleId,
  children,
}: {
  readonly title: ReactNode;
  readonly titleId?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="vpick-type">
      <div className="vpick-title" id={titleId}>
        {title}
      </div>
      {children}
    </div>
  );
}
