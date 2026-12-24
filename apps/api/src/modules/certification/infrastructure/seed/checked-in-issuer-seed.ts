import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  CertificationIssuerSeed,
  SeededIssuerList,
} from '../../application/ports/issuer-seed';
import { issuerNameIn, issuerNameKey } from '../../domain/registry';
import { isCertificationTypeCode } from '../../domain/type-revision';
import { loadFileIssuerSeeds } from './file-issuer-seed';
import { ZZ_CERTIFICATION_ISSUERS } from './zz.issuers.seed';

/** A starting list that breaks a rule: refused at boot and by the unit test. */
export class CertificationIssuerSeedError extends Error {}

const KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const defaultSeeds = (): Readonly<Record<string, readonly SeededIssuerList[]>> => ({
  ...loadFileIssuerSeeds(),
  ZZ: ZZ_CERTIFICATION_ISSUERS,
});

/** One list per type; within it every key and every name once, each name as an admin may write it. */
export function assertIssuerSeed(lists: readonly SeededIssuerList[]): void {
  const refuse = (message: string): never => {
    throw new CertificationIssuerSeedError(message);
  };
  const types = new Set<string>();
  for (const { typeCode, issuers } of lists) {
    if (!isCertificationTypeCode(typeCode)) refuse(`Type code "${typeCode}" is not a valid code`);
    if (types.has(typeCode)) refuse(`Type "${typeCode}" has two issuer lists`);
    types.add(typeCode);
    const keys = new Set<string>();
    const names = new Set<string>();
    for (const { key, displayName } of issuers) {
      if (!KEY.test(key)) refuse(`Issuer key "${key}" of "${typeCode}" is not lower-case kebab`);
      if (keys.has(key)) refuse(`Issuer key "${key}" of "${typeCode}" is listed twice`);
      keys.add(key);
      const name = issuerNameIn(displayName);
      if (!name.ok || name.value !== displayName)
        refuse(`The name of issuer "${key}" is not valid`);
      const nameKey = issuerNameKey(displayName);
      if (names.has(nameKey)) refuse(`The name of issuer "${key}" is listed twice`);
      names.add(nameKey);
    }
  }
}

/** The checked-in starting lists by Market id; a Market with none has no list. */
export class CheckedInIssuerSeed implements CertificationIssuerSeed {
  readonly #seeds: Readonly<Record<string, readonly SeededIssuerList[]>>;

  constructor(seeds: Readonly<Record<string, readonly SeededIssuerList[]>> = defaultSeeds()) {
    this.#seeds = seeds;
    for (const lists of Object.values(seeds)) assertIssuerSeed(lists);
  }

  lists(market: MarketContext): readonly SeededIssuerList[] {
    return this.#seeds[market.marketId] ?? [];
  }
}
