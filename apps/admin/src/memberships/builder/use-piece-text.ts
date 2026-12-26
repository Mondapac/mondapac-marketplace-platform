'use client';

import { humanCode } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { andText, numberFormat, partsText } from '../../shared/intl.ts';
import { decimalsOf, formatMinor } from '../../wallet/money.ts';
import type {
  ConditionTree,
  Library,
  Offer,
  Piece,
  PieceField,
  PieceUse,
  RefLists,
} from './types.ts';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The plan builder's values in words. A piece with a sentence of its own under
 * `memberships.builder.piece` uses it; any other piece reads "Label value, label value" from its
 * fields, so a new library piece needs no change here.
 */
export function usePieceText(library: Library, refs: RefLists = {}) {
  const t = useTranslations('memberships.builder');
  const locale = useLocale();
  const { currency } = library;

  const money = (minor: number, of = currency) => {
    const text = formatMinor(String(minor), of, locale);
    const decimals = decimalsOf(of) ?? 0;
    // A round amount reads better without its zeros ("$500").
    return decimals > 0 && minor % 10 ** decimals === 0
      ? text.replace(new RegExp(`[.,]0{${decimals}}(?!\\d)`), '')
      : text;
  };
  const percent = (bps: number) =>
    numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);
  const usd = (micro: number) =>
    numberFormat(locale, {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'code',
      maximumFractionDigits: 6,
    }).format(micro / 1_000_000);
  const list = (items: readonly string[]) => andText(items, locale);

  /** One choice in words; a code without words of its own is spelled out. */
  const option = (code: string): string =>
    t.has(`option.${code}` as 'option.manual')
      ? t(`option.${code}` as 'option.manual')
      : humanCode(code);

  const integer = (value: number, unit: string | undefined): string => {
    if (unit === 'bps') return percent(value);
    if (unit === 'micro-usd') return usd(value);
    if (unit === 'days' || unit === 'months' || unit === 'hours') {
      return t(`unit.${unit}`, { count: value });
    }
    return numberFormat(locale).format(value);
  };

  function fieldText(field: PieceField, value: unknown): string {
    if (value === null || value === undefined) return t('no-limit');
    switch (field.type) {
      case 'integer':
        return typeof value === 'number' ? integer(value, field.unit) : '-';
      case 'money':
        return isRecord(value) && typeof value.amountMinor === 'number'
          ? money(value.amountMinor, typeof value.currency === 'string' ? value.currency : currency)
          : '-';
      case 'boolean':
        return value === true ? t('on') : t('off');
      case 'choice':
        return typeof value === 'string' ? option(value) : '-';
      case 'choices':
        return Array.isArray(value) && value.length > 0
          ? list(value.map((each) => option(String(each))))
          : t('none');
      case 'refs': {
        const known = refs[field.of ?? ''] ?? [];
        return Array.isArray(value)
          ? list(value.map((id) => known.find((each) => each.value === id)?.label ?? String(id)))
          : '-';
      }
      default:
        return '-';
    }
  }

  /** What a field accepts, as the hint under its control. */
  function boundsText(field: PieceField): string | null {
    let range: string | null = null;
    if (field.type === 'integer' && field.min !== undefined && field.max !== undefined) {
      range = t('range', {
        min:
          field.unit === 'bps' || field.unit === 'micro-usd'
            ? integer(field.min, field.unit)
            : numberFormat(locale).format(field.min),
        max: integer(field.max, field.unit),
      });
    }
    if (field.type === 'money' && field.minMinor !== undefined && field.maxMinor !== undefined) {
      range = t('range', { min: money(field.minMinor), max: money(field.maxMinor) });
    }
    if (field.optional !== true) return range;
    return range === null ? t('empty-no-limit') : `${range}. ${t('empty-no-limit')}`;
  }

  /** The piece's own sentence, null when it has none. A switch and an empty limit are codes in it. */
  function sentence(use: PieceUse, piece: Piece): string | null {
    const own = `piece.${piece.key}`;
    if (!t.has(own as 'piece.orders.spend')) return null;
    const value = isRecord(use.value) ? use.value : {};
    const words = piece.fields.map((field): [string, string] => {
      const held = value[field.name];
      if (held === null || held === undefined) return [field.name, 'none'];
      return [field.name, typeof held === 'boolean' ? String(held) : fieldText(field, held)];
    });
    return t(own as 'piece.orders.spend', Object.fromEntries(words));
  }

  /** The value of a piece on one line. */
  function valueText(use: PieceUse, piece: Piece): string {
    const own = sentence(use, piece);
    if (own !== null) return own;
    const value = isRecord(use.value) ? use.value : {};
    if (piece.fields.length === 1) return fieldText(piece.fields[0]!, value[piece.fields[0]!.name]);
    return partsText(
      piece.fields.map((field) =>
        t('field-value', { label: field.label, value: fieldText(field, value[field.name]) }),
      ),
      locale,
      ', ',
    );
  }

  const conditionText = (use: PieceUse): string => {
    const piece = library.conditions.find((each) => each.key === use.key);
    if (piece === undefined) return t('unknown-piece.named', { key: use.key });
    return (
      sentence(use, piece) ?? t('field-value', { label: piece.label, value: valueText(use, piece) })
    );
  };

  /** A condition tree as a sentence, with a group in brackets; null for no condition. */
  function treeText(tree: ConditionTree): string | null {
    if (tree.items.length === 0) return null;
    const join = (mode: 'all' | 'any', parts: readonly string[]) =>
      parts.join(` ${t(mode === 'all' ? 'and' : 'or')} `);
    return join(
      tree.mode,
      tree.items.map((item) => {
        if (!('items' in item)) return conditionText(item);
        const inner = join(item.mode, item.items.map(conditionText));
        return item.items.length > 1 && tree.items.length > 1 ? `(${inner})` : inner;
      }),
    );
  }

  const benefitText = (use: PieceUse): string => {
    const piece = library.benefits.find((each) => each.key === use.key);
    return piece === undefined ? t('unknown-piece.short') : valueText(use, piece);
  };

  const offerKind = (kind: string): string =>
    t.has(`offer.kind.${kind}` as 'offer.kind.pass')
      ? t(`offer.kind.${kind}` as 'offer.kind.pass')
      : humanCode(kind);

  const offerText = (offer: Offer): string =>
    partsText(
      [
        ...(offer.price === null ? [] : [money(offer.price.amountMinor, offer.price.currency)]),
        t('unit.months', { count: offer.months }),
        ...(offer.trialDays > 0 ? [t('offer.trial', { count: offer.trialDays })] : []),
        ...(offer.capacity === null ? [] : [t('offer.up-to', { count: offer.capacity })]),
      ],
      locale,
      ', ',
    );

  const symbol = (() => {
    try {
      const parts = numberFormat(locale, { style: 'currency', currency }).formatToParts(0);
      return parts.find((part) => part.type === 'currency')?.value ?? currency;
    } catch {
      return currency;
    }
  })();

  return {
    money,
    symbol,
    option,
    boundsText,
    fieldText,
    conditionText,
    treeText,
    benefitText,
    offerKind,
    offerText,
  };
}

export type PieceText = ReturnType<typeof usePieceText>;
