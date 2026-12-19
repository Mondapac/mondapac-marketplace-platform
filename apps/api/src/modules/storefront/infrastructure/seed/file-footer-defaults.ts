import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import { z } from 'zod';
import type { FooterDefaults } from '../../application/ports/footer-defaults';
import type { Problems } from '../../domain/fields';
import { DEFAULT_FOOTER, parseFooter, type FooterDocument } from '../../domain/footer';

/** The directory of the per-Market default footers (`config/storefront-footer-defaults/<MARKET>.json`). */
export const DEFAULT_FOOTER_DEFAULTS_DIR = path.resolve(
  __dirname,
  '../../../../../../../config/storefront-footer-defaults',
);

const file = z.strictObject({
  market: z.string().regex(/^[A-Z][A-Z0-9_]{1,7}$/),
  note: z.string().optional(),
  document: z.unknown(),
});

const logger = new Logger('StorefrontFooterDefaultFiles');

/** A default footer file that is unreadable, malformed or fails the footer checks: start-up stops. */
export class FooterDefaultsFileError extends Error {}

/**
 * Reads every `<MARKET>.json` of the directory and checks its document as an admin's save would
 * be checked. A missing directory is an empty set; a bad file throws.
 */
export function loadFileFooterDefaults(
  directory: string = DEFAULT_FOOTER_DEFAULTS_DIR,
): Readonly<Record<string, FooterDocument>> {
  const defaults: Record<string, FooterDocument> = {};
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith('.json'));
  } catch {
    logger.warn({ msg: 'storefront.footer-defaults.no-directory', directory });
    return defaults;
  }
  for (const name of names) {
    const fail = (why: string): never => {
      throw new FooterDefaultsFileError(`${name}: ${why}`);
    };
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path.join(directory, name), 'utf8'));
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'unreadable');
    }
    const parsed = file.safeParse(raw);
    if (!parsed.success) return fail(parsed.error.message);
    if (path.basename(name, '.json') !== parsed.data.market) {
      fail(`names Market ${parsed.data.market}`);
    }
    const problems: Problems = [];
    const document = parseFooter(problems, 'document', parsed.data.document);
    if (document === null || problems.length > 0) return fail(JSON.stringify(problems));
    defaults[parsed.data.market] = document;
  }
  return defaults;
}

/** The checked-in default footers by Market id; any other Market gets the built-in footer. */
export class FileFooterDefaults implements FooterDefaults {
  readonly #defaults: Readonly<Record<string, FooterDocument>>;

  constructor(defaults: Readonly<Record<string, FooterDocument>> = loadFileFooterDefaults()) {
    this.#defaults = defaults;
  }

  forMarket(market: MarketContext): FooterDocument {
    return this.#defaults[market.marketId] ?? DEFAULT_FOOTER;
  }
}
