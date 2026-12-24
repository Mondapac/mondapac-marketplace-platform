import { pickText } from '@mondapac/shared-kernel';
import type { MarketTransaction } from '../../../platform/persistence/prisma.service';
import type { PublishedVariantType } from '../contracts/catalog.facade';
import {
  DEFAULT_VARIANT_TYPE_SETTINGS,
  orderOptions,
  type VariantDisplayStyle,
  type VariantOptionOrder,
} from '../domain/variant-type-settings';
import { asTexts } from './locale-pick';
import type { AxisFacts } from './variant-axis-values';

/**
 * The variant types of a published product for its page: the axes its Variants use, each with its
 * name, the display style and the used options in the order the admin's setting gives (the same
 * {@link orderOptions} the admin page previews, over ALL the type's options, then cut to the used
 * ones). Types come in `axisOrder` (the feature set's order), then by code. A type without stored
 * settings has the defaults. Two statements, scoped by `marketId`.
 */
export async function readVariantTypes(
  tx: MarketTransaction,
  marketId: string,
  facts: AxisFacts,
  axisOrder: readonly string[],
  locales: { readonly requested: string; readonly fallback: string },
): Promise<PublishedVariantType[]> {
  const used = new Map<string, Set<string>>();
  for (const map of facts.maps) {
    for (const [code, option] of Object.entries(map)) {
      used.set(code, (used.get(code) ?? new Set()).add(option));
    }
  }
  if (used.size === 0) return [];
  const definitions = [...facts.definitions.values()];
  const names = await tx.catalogAttributeDefinitionRevision.findMany({
    where: {
      marketId,
      id: { in: definitions.flatMap((d) => (d.revisionId === null ? [] : [d.revisionId])) },
    },
    select: { id: true, names: true },
  });
  const settings = await tx.catalogVariantTypeSetting.findMany({
    where: { marketId, definitionId: { in: definitions.map((d) => d.id) } },
    select: {
      definitionId: true,
      currentRevision: { select: { displayStyle: true, optionOrder: true, swatches: true } },
    },
  });
  const rank = (code: string) => {
    const at = axisOrder.indexOf(code);
    return at === -1 ? axisOrder.length : at;
  };
  const codes = [...used.keys()].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
  return codes.map((code) => {
    const definition = facts.definitions.get(code);
    const stored = settings.find((row) => row.definitionId === definition?.id)?.currentRevision;
    const displayStyle = (stored?.displayStyle ??
      DEFAULT_VARIANT_TYPE_SETTINGS.displayStyle) as VariantDisplayStyle;
    const optionOrder = (stored?.optionOrder ??
      DEFAULT_VARIANT_TYPE_SETTINGS.optionOrder) as VariantOptionOrder;
    const swatches = new Map(Object.entries(asTexts(stored?.swatches) ?? {}));
    const known = facts.options.get(definition?.revisionId ?? '') ?? [];
    const taken = used.get(code)!;
    // An option the published definition does not hold keeps its code as its label, last.
    const unknown = [...taken]
      .filter((option) => !known.some((entry) => entry.code === option))
      .sort()
      .map((option) => ({ code: option, labels: {} }));
    const ordered = [
      ...orderOptions(known, optionOrder, locales.requested, locales.fallback).filter((option) =>
        taken.has(option.code),
      ),
      ...unknown,
    ];
    const texts = asTexts(names.find((row) => row.id === definition?.revisionId)?.names) ?? {};
    return {
      code,
      name: pickText(texts, locales.requested, locales.fallback) ?? code,
      displayStyle,
      options: ordered.map((option) => ({
        code: option.code,
        label: pickText(option.labels, locales.requested, locales.fallback) ?? option.code,
        swatch: displayStyle === 'swatches' ? (swatches.get(option.code) ?? null) : null,
      })),
    };
  });
}
