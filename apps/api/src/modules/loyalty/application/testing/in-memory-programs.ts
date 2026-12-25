import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { ProgramVersion } from '../../domain/program-terms';
import type { ProgramName, ProgramRepository } from '../ports/program.repository';

const compare = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b);

/** {@link ProgramRepository} of one Market in memory, for the use-case tests. */
export class InMemoryPrograms implements ProgramRepository {
  readonly versions: ProgramVersion[] = [];
  readonly names: ProgramName[] = [];
  /** Another admin wins the next write. */
  taken = false;

  inForce(_market: MarketContext, at: Temporal.Instant) {
    const begun = this.versions
      .filter((one) => one.cancelledAt === null && compare(one.effectiveFrom, at) <= 0)
      .sort((a, b) => compare(a.effectiveFrom, b.effectiveFrom) || a.version - b.version);
    return Promise.resolve(begun.at(-1) ?? null);
  }

  startedRates(_market: MarketContext, at: Temporal.Instant) {
    return Promise.resolve(
      this.versions
        .filter((one) => one.cancelledAt === null && compare(one.effectiveFrom, at) <= 0)
        .flatMap(({ rows }) => rows),
    );
  }

  scheduled(_market: MarketContext, after: Temporal.Instant) {
    return Promise.resolve(
      this.versions.find(
        (one) => one.cancelledAt === null && compare(one.effectiveFrom, after) > 0,
      ) ?? null,
    );
  }

  lastVersion() {
    return Promise.resolve(this.versions.length);
  }

  list(_market: MarketContext, before: number | null, limit: number) {
    const older = this.versions.filter(({ version }) => before === null || version < before);
    return Promise.resolve(older.reverse().slice(0, limit));
  }

  insert(_market: MarketContext, version: ProgramVersion) {
    if (this.taken) return Promise.resolve(false);
    this.versions.push(version);
    return Promise.resolve(true);
  }

  cancel(_market: MarketContext, version: number, at: Temporal.Instant) {
    if (this.taken) return Promise.resolve(false);
    this.versions[version - 1] = { ...this.versions[version - 1]!, cancelledAt: at };
    return Promise.resolve(true);
  }

  name() {
    return Promise.resolve(this.names.at(-1) ?? null);
  }

  insertName(_market: MarketContext, name: ProgramName) {
    if (this.taken) return Promise.resolve(false);
    this.names.push(name);
    return Promise.resolve(true);
  }
}
