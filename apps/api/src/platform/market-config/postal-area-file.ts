import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { MarketId } from '@mondapac/shared-kernel';
import { z } from 'zod';
import { parsePostcodeEntries, type ParsedPostcodes } from './postcode-entry';
import type { BoundarySource } from './service-area-boundaries';
import { InvalidServiceAreaConfigError } from './service-area-errors';

/** The bundled file of a Market: config/postal-areas/<MARKET>/postal-areas.geojson (ADR-0060). */
export const POSTAL_AREA_FILE = 'postal-areas.geojson';

type Position = readonly [number, number];
type Ring = readonly Position[];

/** One postal area's shape in WGS 84 degrees ([longitude, latitude]). */
export type PostalAreaGeometry =
  | { readonly type: 'Polygon'; readonly coordinates: readonly Ring[] }
  | { readonly type: 'MultiPolygon'; readonly coordinates: readonly (readonly Ring[])[] };

/** A Market's postal-area shapes by postcode, and who made them (CC BY needs credit). */
export interface PostalAreaFile {
  readonly market: MarketId;
  readonly source: BoundarySource & { readonly url?: string };
  readonly byPostcode: ReadonlyMap<string, PostalAreaGeometry>;
}

const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const ring = z
  .array(position)
  .min(4)
  .refine(
    (points) => {
      // Zod keeps checking after .min(4) fails; an empty ring must not reach points[0].
      if (points.length < 4) return false;
      const first = points[0]!;
      const last = points[points.length - 1]!;
      return first[0] === last[0] && first[1] === last[1];
    },
    { message: 'a ring must end at its first point' },
  );
const polygon = z.array(ring).min(1);

const fileSchema = z.object({
  type: z.literal('FeatureCollection'),
  market: z.string(),
  field: z.string().min(1),
  source: z.strictObject({
    name: z.string().min(1).max(200),
    licence: z.string().min(1).max(100),
    attribution: z.string().min(1).max(200),
    url: z.url().optional(),
  }),
  features: z
    .array(
      z.object({
        type: z.literal('Feature'),
        properties: z.record(z.string(), z.unknown()),
        geometry: z.discriminatedUnion('type', [
          z.strictObject({ type: z.literal('Polygon'), coordinates: polygon }),
          z.strictObject({ type: z.literal('MultiPolygon'), coordinates: z.array(polygon).min(1) }),
        ]),
      }),
    )
    .min(1),
});

/**
 * Reads and checks a Market's bundled postal-area file (made by
 * scripts/service-areas/fetch-postal-areas.mjs). Returns undefined when the Market has none: its
 * areas then have no outline, and nothing else changes. An invalid file, a file of another Market
 * or a postcode listed twice is an error, so a wrong shape is never drawn.
 *
 * The AU file takes about 55 MB of heap once parsed: call this when an outline is built (an area
 * is saved) and drop the result, never at boot or on a map read (ADR-0060 decision 6).
 */
export function loadPostalAreaFile(
  directory: string,
  market: MarketId,
): PostalAreaFile | undefined {
  const file = path.join(directory, market, POSTAL_AREA_FILE);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new InvalidServiceAreaConfigError(`${file} cannot be read`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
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
  const { data } = parsed;
  if (data.market !== market) {
    throw new InvalidServiceAreaConfigError(
      `${file} declares market "${data.market}"; it must match its folder`,
    );
  }
  const byPostcode = new Map<string, PostalAreaGeometry>();
  for (const feature of data.features) {
    const code = feature.properties[data.field];
    if (typeof code !== 'string' || !/^[A-Z0-9]{1,10}$/u.test(code)) {
      throw new InvalidServiceAreaConfigError(`${file}: a feature has no valid "${data.field}"`);
    }
    if (byPostcode.has(code)) {
      throw new InvalidServiceAreaConfigError(`${file}: postcode ${code} is listed twice`);
    }
    byPostcode.set(code, feature.geometry);
  }
  return Object.freeze({
    market,
    source: Object.freeze({ ...data.source }),
    byPostcode,
  });
}

/**
 * The postcodes of the file that a ServiceArea's entries ("4500", "4000-4179") cover, sorted
 * lexically (numeric order for codes of one length). A
 * listed postcode with no postal area (a PO-box-only number) simply has no shape.
 */
export function postalAreasCovered(
  file: PostalAreaFile,
  entries: readonly string[],
): readonly string[] {
  const parsed = parsePostcodeEntries(entries);
  return [...file.byPostcode.keys()].filter((code) => covers(parsed, code)).sort();
}

function covers(parsed: ParsedPostcodes, code: string): boolean {
  if (parsed.exact.has(code)) return true;
  if (!/^\d+$/u.test(code)) return false;
  const value = Number(code);
  return parsed.intervals.some(
    (interval) =>
      interval.length === code.length && interval.low <= value && value <= interval.high,
  );
}
