import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import { z } from 'zod';
import type { SeededIssuerList } from '../../application/ports/issuer-seed';

/**
 * The directory of the per-Market starting lists of issuers
 * (`config/certification-issuer-seed/<MARKET>.json`): Market data, so no issuer's name is in core
 * code (ADR-0003 decision 2). Its README says how to change a file.
 */
export const DEFAULT_ISSUER_SEED_DIR = path.resolve(
  __dirname,
  '../../../../../../../config/certification-issuer-seed',
);

const file = z.strictObject({
  market: z.string().regex(/^[A-Z][A-Z0-9_]{1,7}$/),
  note: z.string().optional(),
  lists: z.array(
    z.strictObject({
      typeCode: z.string(),
      source: z.strictObject({
        publisher: z.string().min(1),
        title: z.string().min(1),
        url: z.url({ protocol: /^https$/ }),
        // The admin's note on a seeded issuer says "export"; another purpose needs another note.
        purpose: z.literal('export'),
        currentAsOf: z.iso.date(),
        readOn: z.iso.date(),
      }),
      // Strict: a row that names a state, an expert reference or anything else is refused.
      issuers: z.array(
        z.strictObject({
          key: z.string(),
          displayName: z.string(),
          locality: z.string().min(1).optional(),
        }),
      ),
    }),
  ),
});

const logger = new Logger('CertificationIssuerSeedFiles');

/** A seed file that is unreadable, malformed or named for another Market: the start-up stops. */
export class IssuerSeedFileError extends Error {}

/** Reads every `<MARKET>.json` of the directory. A missing directory is an empty set. */
export function loadFileIssuerSeeds(
  directory: string = DEFAULT_ISSUER_SEED_DIR,
): Readonly<Record<string, readonly SeededIssuerList[]>> {
  const seeds: Record<string, readonly SeededIssuerList[]> = {};
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith('.json'));
  } catch {
    logger.warn({ msg: 'certification.seed-issuers.no-seed-directory', directory });
    return seeds;
  }
  for (const name of names) {
    const parsed = file.safeParse(JSON.parse(readFileSync(path.join(directory, name), 'utf8')));
    if (!parsed.success) throw new IssuerSeedFileError(`${name}: ${parsed.error.message}`);
    if (path.basename(name, '.json') !== parsed.data.market) {
      throw new IssuerSeedFileError(`${name}: names Market ${parsed.data.market}`);
    }
    seeds[parsed.data.market] = parsed.data.lists.map(({ typeCode, issuers }) => ({
      typeCode,
      issuers: issuers.map(({ key, displayName }) => ({ key, displayName })),
    }));
  }
  return seeds;
}
