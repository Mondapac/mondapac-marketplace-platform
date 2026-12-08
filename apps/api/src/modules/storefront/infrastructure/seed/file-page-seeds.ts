import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import { z } from 'zod';
import type { PageSeeds } from '../../application/ports/page-seeds';
import { isModuleKey, parseModuleConfig } from '../../domain/modules';
import { SYSTEM_PAGES, templateOf, type DefaultPlacement } from '../../domain/templates';

/**
 * The directory of the per-Market starting texts (`config/storefront-page-seeds/<MARKET>.json`):
 * Market data, so a Market's legal drafts live in a configuration file and not in core code
 * (ADR-0003 decision 2).
 */
export const DEFAULT_PAGE_SEED_DIR = path.resolve(
  __dirname,
  '../../../../../../../config/storefront-page-seeds',
);

const placement = z.strictObject({ module: z.string(), config: z.record(z.string(), z.unknown()) });
const file = z.strictObject({
  market: z.string().regex(/^[A-Z][A-Z0-9_]{1,7}$/),
  note: z.string().optional(),
  pages: z.record(z.string(), z.record(z.string(), z.array(placement))),
});

type Seeds = Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<string, readonly DefaultPlacement[]>>>>>
>;

const logger = new Logger('StorefrontPageSeedFiles');

/** A seed file that is unreadable, malformed or breaks a page's template: the start-up stops. */
export class PageSeedFileError extends Error {}

/**
 * Reads every `<MARKET>.json` of the directory and checks each page against its template and each
 * module against its own settings check, as an admin's edit would be. A missing directory is an
 * empty set; a bad file throws.
 */
export function loadFilePageSeeds(directory: string = DEFAULT_PAGE_SEED_DIR): Seeds {
  const seeds: Record<string, Record<string, Record<string, readonly DefaultPlacement[]>>> = {};
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith('.json'));
  } catch {
    logger.warn({ msg: 'storefront.page-seeds.no-seed-directory', directory });
    return seeds;
  }
  for (const name of names) {
    const fail = (why: string): never => {
      throw new PageSeedFileError(`${name}: ${why}`);
    };
    const parsed = file.safeParse(JSON.parse(readFileSync(path.join(directory, name), 'utf8')));
    if (!parsed.success) return fail(parsed.error.message);
    const data = parsed.data;
    if (path.basename(name, '.json') !== data.market) fail(`names Market ${data.market}`);
    const pages: Record<string, Record<string, readonly DefaultPlacement[]>> = {};
    for (const [key, slots] of Object.entries(data.pages)) {
      const definition = SYSTEM_PAGES.get(key);
      if (definition === undefined) return fail(`${key} is not a system page`);
      if (definition.editLevel !== 'full') fail(`${key} is not fully editable`);
      const template = templateOf(definition.templateKey);
      const out: Record<string, readonly DefaultPlacement[]> = {};
      for (const [slotKey, list] of Object.entries(slots)) {
        const slot = template.slots.find((entry) => entry.key === slotKey);
        if (slot === undefined || slot.kind !== 'modules')
          return fail(`${key}.${slotKey} is no slot`);
        if (list.length < slot.min || list.length > slot.max) {
          fail(`${key}.${slotKey} holds ${list.length} modules`);
        }
        out[slotKey] = list.map((entry, index) => {
          const at = `${key}.${slotKey}.${index}`;
          const module = entry.module;
          if (!isModuleKey(module) || !slot.modules.includes(module)) {
            return fail(`${at}: module ${module} is not allowed here`);
          }
          const checked = parseModuleConfig(module, entry.config);
          if (!checked.ok) return fail(`${at}: ${JSON.stringify(checked.problems)}`);
          return { module, config: checked.config };
        });
      }
      for (const slot of template.slots) {
        if (slot.kind === 'modules' && slot.min > 0 && out[slot.key] === undefined) {
          fail(`${key}.${slot.key} needs at least ${slot.min} modules`);
        }
      }
      pages[key] = out;
    }
    seeds[data.market] = pages;
  }
  return seeds;
}

/** The checked-in starting texts by Market id; a Market with none starts every page empty. */
export class FilePageSeeds implements PageSeeds {
  readonly #seeds: Seeds;

  constructor(seeds: Seeds = loadFilePageSeeds()) {
    this.#seeds = seeds;
  }

  forPage(
    market: MarketContext,
    systemKey: string,
  ): Readonly<Record<string, readonly DefaultPlacement[]>> | null {
    return this.#seeds[market.marketId]?.[systemKey] ?? null;
  }
}
