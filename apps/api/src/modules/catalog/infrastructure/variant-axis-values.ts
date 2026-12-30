import { pickText } from '@mondapac/shared-kernel';
import type { MarketTransaction } from '../../../platform/persistence/prisma.service';
import type { VariantAxisValue } from '../contracts/catalog.facade';
import { asTexts } from './locale-pick';

const isStringMap = (value: unknown): value is Record<string, string> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** What the axis reads share: the stored option maps and the PUBLISHED options they name. */
export interface AxisFacts {
  /** The `optionValues` of each variant, in the order asked. */
  readonly maps: readonly Readonly<Record<string, string>>[];
  /** Attribute code to its definition's id and published revision; none for an unknown code. */
  readonly definitions: ReadonlyMap<
    string,
    { readonly id: string; readonly revisionId: string | null }
  >;
  /** Published revision id to all its options. */
  readonly options: ReadonlyMap<
    string,
    readonly {
      readonly code: string;
      readonly labels: Record<string, string>;
      readonly position: number;
    }[]
  >;
}

/** Reads the {@link AxisFacts} of stored `optionValues`: two statements however many variants. */
export async function readAxisFacts(
  tx: MarketTransaction,
  marketId: string,
  optionValues: readonly unknown[],
): Promise<AxisFacts> {
  const maps = optionValues.map((raw) => (isStringMap(raw) ? raw : {}));
  const codes = [...new Set(maps.flatMap((map) => Object.keys(map)))];
  if (codes.length === 0) return { maps, definitions: new Map(), options: new Map() };
  const rows = await tx.catalogAttributeDefinition.findMany({
    where: { marketId, code: { in: codes } },
    select: { id: true, code: true, publishedRevisionId: true },
  });
  const definitions = new Map(
    rows.map((row) => [row.code, { id: row.id, revisionId: row.publishedRevisionId }] as const),
  );
  const revisionIds = rows.flatMap((row) =>
    row.publishedRevisionId === null ? [] : [row.publishedRevisionId],
  );
  const optionRows =
    revisionIds.length === 0
      ? []
      : await tx.catalogAttributeDefinitionRevisionOption.findMany({
          where: { marketId, revisionId: { in: revisionIds } },
          select: { revisionId: true, optionCode: true, labels: true, position: true },
        });
  const options = new Map(
    revisionIds.map((revisionId) => [
      revisionId,
      optionRows
        .filter((row) => row.revisionId === revisionId)
        .map((row) => ({
          code: row.optionCode,
          labels: asTexts(row.labels) ?? {},
          position: row.position,
        })),
    ]),
  );
  return { maps, definitions, options };
}

/**
 * The axis values of variants for the facades (variants V2): for each stored `optionValues`
 * (`attributeCode: optionCode`), the attribute, the option and the option's label in the asked
 * locale (fallback as everywhere: the Market's default, then any). Labels follow the PUBLISHED
 * definition revisions, the way the specification rows do; an option with no label gives the
 * option code as its label, never a made-up text. Axes come in attribute-code order so the answer
 * is stable. Pure.
 */
export function axisValuesOf(
  facts: AxisFacts,
  locales: { readonly requested: string; readonly fallback: string },
): VariantAxisValue[][] {
  const labelOf = new Map(
    [...facts.definitions].flatMap(([attributeCode, { revisionId }]) =>
      (revisionId === null ? [] : (facts.options.get(revisionId) ?? [])).map(
        (option) => [`${attributeCode}:${option.code}`, option.labels] as const,
      ),
    ),
  );
  return facts.maps.map((map) =>
    Object.keys(map)
      .sort()
      .map((attributeCode) => {
        const optionCode = map[attributeCode]!;
        const labels = labelOf.get(`${attributeCode}:${optionCode}`);
        return {
          attributeCode,
          optionCode,
          label:
            (labels === undefined ? null : pickText(labels, locales.requested, locales.fallback)) ??
            optionCode,
        };
      }),
  );
}

/**
 * The labels (every language) of the options one variant chose, axis by axis in the family's order
 * (`axisOrder`), then by code; an option without labels is an empty map. Pure.
 */
export function optionLabelsOf(
  facts: AxisFacts,
  chosen: Readonly<Record<string, string>>,
  axisOrder: readonly string[],
): Readonly<Record<string, string>>[] {
  const rank = (code: string) => {
    const at = axisOrder.indexOf(code);
    return at === -1 ? axisOrder.length : at;
  };
  return Object.keys(chosen)
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
    .map((code) => {
      const revisionId = facts.definitions.get(code)?.revisionId ?? '';
      const option = facts.options.get(revisionId)?.find((entry) => entry.code === chosen[code]);
      return option?.labels ?? {};
    });
}

/** {@link readAxisFacts} and {@link axisValuesOf} in one call. */
export async function readAxisValues(
  tx: MarketTransaction,
  marketId: string,
  optionValues: readonly unknown[],
  locales: { readonly requested: string; readonly fallback: string },
): Promise<VariantAxisValue[][]> {
  return axisValuesOf(await readAxisFacts(tx, marketId, optionValues), locales);
}
