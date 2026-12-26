import { isLanguageCode } from '@mondapac/shared-kernel';
import { z } from 'zod';
import { REPORT_REGION_CODE } from './postcode-regions';

/** A text of the Market per language; English is required (the panels' first language). */
const textSchema = z
  .record(
    z.string().refine((code) => isLanguageCode(code), 'must be a bare language code'),
    z.string().trim().min(1).max(60),
  )
  .refine((text) => text['en'] !== undefined, 'an English text ("en") is required');

/**
 * The `sellerMap` section: how the admin panel's seller map (Analytics) looks in this Market
 * (ADR-0074 decision 2). One map shows one Market. Every country word, distance and level comes from
 * here, so the page holds no country's name for a state or a postcode.
 */
export const sellerMapSchema = z.strictObject({
  /** The first level: the Market itself ("Australia"). */
  countryName: textSchema,
  /**
   * The region level (states). Present exactly when the Market has `shipping.postcodeRegions`, and
   * then `names` names each of its regions. A Market without regions goes from country to area.
   */
  regions: z
    .strictObject({
      /** What one region is called: "State". */
      label: textSchema,
      names: z.record(z.string().regex(REPORT_REGION_CODE), textSchema),
    })
    .optional(),
  /** What a council is called ("Council area"). Absent: the city view has no council table. */
  councilLabel: textSchema.optional(),
  /** What a postcode is called: "Postcode", "ZIP code". */
  postcodeLabel: textSchema,
  /** The two rings of the Coverage view, whole numbers of `unit`. */
  coverage: z
    .strictObject({
      unit: z.enum(['km', 'mi']),
      near: z.number().int().min(1).max(500),
      far: z.number().int().min(2).max(1000),
    })
    .refine(({ near, far }) => near < far, 'near must be less than far'),
  /**
   * Whether the Mapbox street map may be shown. It sends the admin's IP address, the viewed area and
   * a random browser id to Mapbox, so it stays off (absent: false) until the Market's legal check is
   * recorded. Off, the page draws the plain map from our own files.
   */
  mapboxEnabled: z.boolean().default(false),
});

export type SellerMapConfig = Readonly<z.infer<typeof sellerMapSchema>>;

/** The differences between the region names and the postcode table, as messages; empty when equal. */
export function regionNameIssues(
  map: Pick<SellerMapConfig, 'regions'>,
  table: Readonly<Record<string, unknown>> | undefined,
): readonly string[] {
  const known = Object.keys(table ?? {});
  const named = Object.keys(map.regions?.names ?? {});
  if (table === undefined) {
    return map.regions === undefined ? [] : ['sellerMap.regions needs shipping.postcodeRegions'];
  }
  if (map.regions === undefined) {
    return ['sellerMap.regions is required when shipping.postcodeRegions is set'];
  }
  return [
    ...known.filter((code) => !named.includes(code)).map((code) => `region ${code} has no name`),
    ...named
      .filter((code) => !known.includes(code))
      .map((code) => `region ${code} is not in shipping.postcodeRegions`),
  ];
}
