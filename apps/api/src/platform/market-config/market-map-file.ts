import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { MarketId } from '@mondapac/shared-kernel';
import { z } from 'zod';
import { REPORT_REGION_CODE } from './postcode-regions';
import { InvalidServiceAreaConfigError } from './service-area-errors';

/** Where a postcode with a shape lies on the map. A postcode without a shape has no entry. */
export interface MapPostcode {
  /** The region (state) by the Market's postcode ranges; null in a Market without regions. */
  readonly region: string | null;
  /** The point that stands for the postcode, [longitude, latitude]. Never a shop's address. */
  readonly centre: readonly [number, number];
  /** The council that covers the largest part of it; null when unknown. */
  readonly council: string | null;
}

/** A Market's light map index (ADR-0074 decision 4). */
export interface MarketMapFile {
  readonly market: MarketId;
  /** Council names by code; empty for a Market without council boundaries. */
  readonly councils: ReadonlyMap<string, string>;
  readonly postcodes: ReadonlyMap<string, MapPostcode>;
}

const councilCode = z.string().regex(/^[A-Za-z0-9_-]{1,20}$/u);
const sourceSchema = z.strictObject({
  name: z.string().min(1).max(200),
  licence: z.string().min(1).max(100),
  attribution: z.string().min(1).max(200),
  url: z.url({ protocol: /^https$/u }).optional(),
});

const fileSchema = z
  .strictObject({
    market: z.string(),
    sources: z.strictObject({ postalAreas: sourceSchema, councils: sourceSchema.optional() }),
    councils: z.record(councilCode, z.string().min(1).max(120)),
    postcodes: z.record(
      z.string().regex(/^[A-Z0-9]{1,10}$/u),
      z.strictObject({
        region: z.string().regex(REPORT_REGION_CODE).nullable(),
        centre: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
        council: councilCode.nullable(),
      }),
    ),
  })
  .superRefine(({ councils, postcodes }, context) => {
    for (const [postcode, { council }] of Object.entries(postcodes)) {
      if (council !== null && !Object.hasOwn(councils, council)) {
        context.addIssue({
          code: 'custom',
          path: ['postcodes', postcode, 'council'],
          message: `council ${council} is not listed`,
        });
      }
    }
  });

/**
 * Reads and checks `<directory>/<MARKET>.json`, made by scripts/market-map/build-market-map.mjs.
 * Undefined when the Market has none: its sellers are then counted as "not on the map". An invalid
 * file or a file of another Market is an error, so a seller is never put in a wrong place.
 *
 * Small (AU: about 250 kB, 2,641 postcodes), so a reader may keep the result.
 */
export function loadMarketMapFile(directory: string, market: MarketId): MarketMapFile | undefined {
  const file = path.join(directory, `${market}.json`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new InvalidServiceAreaConfigError(`${file} cannot be read as JSON`);
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join('.') || 'file'}: ${issue.message}`)
      .join('; ');
    throw new InvalidServiceAreaConfigError(`${file} is invalid: ${issues}`);
  }
  if (parsed.data.market !== market) {
    throw new InvalidServiceAreaConfigError(
      `${file} declares market "${parsed.data.market}"; it must match its file name`,
    );
  }
  return Object.freeze({
    market,
    councils: new Map(Object.entries(parsed.data.councils)),
    postcodes: new Map(Object.entries(parsed.data.postcodes)),
  });
}
