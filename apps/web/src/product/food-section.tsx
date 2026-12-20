'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { Collapsible } from './collapsible.tsx';
import {
  caloriesOf,
  foodOfOffer,
  KEY_NUTRIENTS,
  NUTRIENTS,
  perServing,
  type FoodPanel,
  type Nutrient,
  type OfferFood,
  type ProductFoodRead,
} from './food-facts.ts';
import { useSelected } from './selected-offer.tsx';

// The product page's Food and nutrition section (diet and allergen plan section 9, DA4; storefront
// mock v33): the allergen box, the diet chips, four key nutrition tiles and the "Nutrition facts"
// opener (a dialog, a bottom sheet on a phone) with the label's panel, the allergen statement and
// the ingredients. It follows the Offer on show: a seller's kitchen can add "may contain".
// Restrictive facts show at once; "free from", "complete" and diet labels only after review.

/** Names of codes in the buyer's language (`GET catalog/food-vocabulary`); a code without one shows nothing. */
export interface FoodNames {
  readonly allergens: Readonly<Record<string, string>>;
  readonly diets: Readonly<Record<string, string>>;
}

const COMPUTED = new Set(['low-sugar', 'low-salt', 'low-carb']);

/** The unit of a row (per 100 g/mL); energy is kJ, sodium mg. */
const unitOf = (nutrient: Nutrient): 'kj' | 'mg' | 'g' =>
  nutrient === 'energy' ? 'kj' : nutrient === 'sodium' ? 'mg' : 'g';

function useNumber() {
  const locale = useLocale();
  return (value: number, digits = 1) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
}

/** A code as words ("tree-nut" → "Tree nut"), when the vocabulary has no name for it. */
const wordsOf = (code: string): string => {
  const text = code.replace(/-/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Allergen names in the Market's order (the API's); a code without a name is still shown. */
function namesOf(codes: readonly string[], names: FoodNames['allergens']): string[] {
  return codes.map((code) => names[code] ?? wordsOf(code));
}

export function FoodSection({
  read,
  names,
  preferencesHref,
}: {
  readonly read: ProductFoodRead;
  readonly names: FoodNames;
  /** The Food preferences page, when the buyer may open it; absent hides the link. */
  readonly preferencesHref?: string;
}) {
  const t = useTranslations('product.food');
  const { product, offer } = useSelected();
  if (read.kind === 'hidden') return null;
  if (read.kind === 'unavailable') {
    return (
      <section className="sec food" id="food" aria-labelledby="food-title">
        <h2 id="food-title">{t('title')}</h2>
        <p className="fd-note warn" role="status">
          <Icon name="info" />
          <span>{t('unavailable')}</span>
        </p>
      </section>
    );
  }
  const facts = foodOfOffer(read.food, offer.id);
  const panel = read.food.panel;
  const peek =
    facts.recorded && facts.contains.length > 0
      ? t('peek-contains', { names: namesOf(facts.contains, names.allergens).join(', ') })
      : undefined;
  return (
    <section className="sec food" id="food">
      <Collapsible title={t('title')} level="h2" peek={peek}>
        <AllergenBox facts={facts} names={names} />
        <DietChips facts={facts} names={names} />
        {panel === null ? null : (
          <NutritionPart panel={panel} facts={facts} names={names} productName={product.name} />
        )}
        {preferencesHref === undefined ? null : (
          <p className="fd-prefs">
            <Link href={preferencesHref}>{t('preferences')}</Link>
          </p>
        )}
      </Collapsible>
    </section>
  );
}

function AllergenBox({ facts, names }: { readonly facts: OfferFood; readonly names: FoodNames }) {
  const t = useTranslations('product.food');
  if (!facts.recorded) {
    return (
      <div className="fd-box">
        <h3>{t('allergens')}</h3>
        <p>{t('not-recorded')}</p>
        <p className="fd-check">
          <Icon name="info" />
          <span>{t('check-label')}</span>
        </p>
      </div>
    );
  }
  const { contains, mayContain, statementComplete, reviewed } = facts;
  return (
    <div className="fd-box">
      <h3>{t('allergens')}</h3>
      <dl className="fd-rows">
        <div>
          <dt>{t('contains')}</dt>
          <dd>
            {contains.length > 0 ? (
              <Chips codes={contains} names={names} tone="contains" />
            ) : statementComplete ? (
              t('contains-none')
            ) : (
              t('none-listed')
            )}
          </dd>
        </div>
        {mayContain.length > 0 || statementComplete ? (
          <div>
            <dt>{t('may-contain')}</dt>
            <dd>
              {mayContain.length > 0 ? (
                <Chips codes={mayContain} names={names} tone="may" />
              ) : (
                t('may-contain-none')
              )}
            </dd>
          </div>
        ) : null}
      </dl>
      <p>{statementComplete ? t('complete') : t('incomplete')}</p>
      {reviewed ? null : <p className="fd-review">{t('in-review')}</p>}
      <p className="fd-check">
        <Icon name="info" />
        <span>{t('check-label')}</span>
      </p>
    </div>
  );
}

function Chips({
  codes,
  names,
  tone,
}: {
  readonly codes: readonly string[];
  readonly names: FoodNames;
  readonly tone: 'contains' | 'may';
}) {
  return (
    <ul className={`fd-chips ${tone}`}>
      {namesOf(codes, names.allergens).map((name, index) => (
        <li key={codes[index]}>{name}</li>
      ))}
    </ul>
  );
}

function DietChips({ facts, names }: { readonly facts: OfferFood; readonly names: FoodNames }) {
  const t = useTranslations('product.food');
  if (!facts.recorded || facts.diets.length === 0) return null;
  // A diet this site has no word for is not shown: a label is a claim.
  const shown = facts.diets.filter((code) =>
    COMPUTED.has(code) ? true : names.diets[code] !== undefined,
  );
  if (shown.length === 0) return null;
  return (
    <div className="fd-diet">
      <h3>{t('diet')}</h3>
      <ul className="fd-chips diet">
        {shown.map((code) => (
          <li key={code}>
            <Icon name="check" />
            <b>{COMPUTED.has(code) ? t(`diet-${code as 'low-sugar'}`) : names.diets[code]}</b>
            {COMPUTED.has(code) ? <small>{t('from-panel')}</small> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function NutritionPart({
  panel,
  facts,
  names,
  productName,
}: {
  readonly panel: FoodPanel;
  readonly facts: OfferFood;
  readonly names: FoodNames;
  readonly productName: string;
}) {
  const t = useTranslations('product.food');
  const number = useNumber();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const tiles = KEY_NUTRIENTS.filter((key) => panel.nutrition[key] !== undefined);
  const per = panel.basis === 'per-100ml' ? t('per-100ml') : t('per-100g');
  return (
    <div className="fd-nut">
      {tiles.length === 0 ? null : (
        <>
          <h3>
            {t('nutrition')} <small>· {per}</small>
          </h3>
          <ul className="fd-tiles">
            {tiles.map((key) => {
              const value = panel.nutrition[key]!;
              return (
                <li key={key}>
                  <span>{t(`row-${key}`)}</span>
                  <b className="num">{t(`unit-${unitOf(key)}`, { value: number(value) })}</b>
                  {key === 'energy' ? (
                    <small className="num">
                      {t('cal', { value: number(caloriesOf(value), 0) })}
                    </small>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <button
        type="button"
        className="fd-open"
        ref={opener}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span className="fd-oi" aria-hidden="true">
          <Icon name="receipt" />
        </span>
        <span>
          <b>{t('facts')}</b>
          <small>{t('facts-hint')}</small>
        </span>
        <Icon name="chevr" />
      </button>
      {open ? (
        <FactsDialog
          panel={panel}
          facts={facts}
          names={names}
          productName={productName}
          onClose={() => {
            setOpen(false);
            opener.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </div>
  );
}

function FactsDialog({
  panel,
  facts,
  names,
  productName,
  onClose,
}: {
  readonly panel: FoodPanel;
  readonly facts: OfferFood;
  readonly names: FoodNames;
  readonly productName: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('product.food');
  const number = useNumber();
  const { setDialogOpen } = useStore();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const start = useRef<number | null>(null);

  // The page is inert behind it; Esc closes it; focus goes to the title (mock v33).
  useEffect(() => {
    setDialogOpen(true);
    title.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      setDialogOpen(false);
    };
  }, [onClose, setDialogOpen]);

  const rows = NUTRIENTS.filter((key) => panel.nutrition[key] !== undefined);
  const serving = panel.servingSize;
  const unit = panel.basis === 'per-100ml' ? 'ml' : 'g';
  const cell = (key: Nutrient, value: number | null) =>
    value === null ? '' : t(`unit-${unitOf(key)}`, { value: number(value) });
  return createPortal(
    <div className="smodal fd-modal">
      <div className="sscrim" onClick={onClose} />
      <div
        className="fd-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // Swipe down on the grab handle closes the phone sheet.
        onTouchStart={(event) => {
          start.current = event.touches[0]?.clientY ?? null;
        }}
        onTouchEnd={(event) => {
          const from = start.current;
          const to = event.changedTouches[0]?.clientY;
          start.current = null;
          if (from !== null && to !== undefined && to - from > 80) onClose();
        }}
      >
        <span className="fd-grab" aria-hidden="true" />
        <div className="fd-head">
          <div>
            <h2 id={titleId} ref={title} tabIndex={-1}>
              {t('facts')}
            </h2>
            <p>
              <bdi>{productName}</bdi>
            </p>
          </div>
          <button className="smx" type="button" aria-label={t('close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div className="fd-body">
          {rows.length === 0 ? null : (
            <div className="fd-label">
              <h3>{t('panel-title')}</h3>
              <table>
                <caption className="sr-only">{t('panel-title')}</caption>
                {serving === null ? null : (
                  <tbody className="fd-serv">
                    <tr>
                      <th scope="row">{t('serving-size')}</th>
                      <td colSpan={2}>{t(`unit-${unit}`, { value: number(serving) })}</td>
                    </tr>
                  </tbody>
                )}
                <thead>
                  <tr>
                    <td />
                    {serving === null ? null : <th scope="col">{t('per-serving')}</th>}
                    <th scope="col">
                      {panel.basis === 'per-100ml' ? t('col-100ml') : t('col-100g')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((key) => {
                    const value = panel.nutrition[key]!;
                    const sub = key === 'fatSaturated' || key === 'sugars';
                    return (
                      <tr key={key} className={sub ? 'sub' : undefined}>
                        <th scope="row">{t(`row-${key}`)}</th>
                        {serving === null ? null : (
                          <td className="num">{cell(key, perServing(value, serving))}</td>
                        )}
                        <td className="num">{cell(key, value)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="fd-small">{t('panel-note')}</p>
            </div>
          )}
          <h3>{t('statement')}</h3>
          {facts.recorded ? (
            <>
              <p>
                <b>{t('contains')}:</b>{' '}
                {facts.contains.length > 0
                  ? namesOf(facts.contains, names.allergens).join(', ')
                  : facts.statementComplete
                    ? t('contains-none')
                    : t('none-listed')}
              </p>
              {facts.mayContain.length > 0 ? (
                <p>
                  <b>{t('may-contain')}:</b> {namesOf(facts.mayContain, names.allergens).join(', ')}
                </p>
              ) : null}
            </>
          ) : (
            <p>{t('not-recorded')}</p>
          )}
          {panel.ingredients === null ? null : (
            <>
              <h3>{t('ingredients')}</h3>
              <p className="fd-ingr">{panel.ingredients}</p>
            </>
          )}
          <h3>{t('source')}</h3>
          <p className="fd-small">{t('source-text')}</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
