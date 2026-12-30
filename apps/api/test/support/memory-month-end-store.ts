import { Temporal } from '@mondapac/shared-kernel';
import type { MonthEndStore } from '../../src/modules/reporting/application/ports/month-end-store';
import type { MonthEndPackage } from '../../src/modules/reporting/domain/month-end-package';

/** `reporting.month_end_packages` in memory, with the rules of the table. */
export class MemoryMonthEndStore implements MonthEndStore {
  rows: (MonthEndPackage & { takes: number; takenAt: Temporal.Instant | null })[] = [];
  request: MonthEndStore['request'] = (_market, asked) => {
    const waiting = this.rows.find((r) => r.month === asked.month && r.state === 'waiting');
    if (waiting) return Promise.resolve({ id: waiting.id, created: false });
    this.rows.push({
      ...asked,
      ...{ state: 'waiting', finishedAt: null, failure: null, version: null, file: null },
      ...{ figures: null, purgedAt: null, takes: 0, takenAt: null },
    });
    return Promise.resolve({ id: asked.id, created: true });
  };
  ofMonths: MonthEndStore['ofMonths'] = (_market, from, to) =>
    Promise.resolve(this.rows.filter((r) => r.month >= from && r.month <= to));
  version: MonthEndStore['version'] = (_market, asked, version) =>
    Promise.resolve(this.rows.find((r) => r.month === asked && r.version === version) ?? null);
  take: MonthEndStore['take'] = (_market, now, staleBefore) => {
    const row = this.rows.find(
      (r) =>
        r.state === 'waiting' &&
        (r.takenAt === null || Temporal.Instant.compare(r.takenAt, staleBefore) < 0),
    );
    if (!row) return Promise.resolve(null);
    row.takes += 1;
    row.takenAt = now;
    return Promise.resolve({ ...row });
  };
  finish: MonthEndStore['finish'] = (_market, taken, outcome, at) => {
    const n = this.rows.findIndex(
      (r) => r.id === taken.id && r.state === 'waiting' && r.takes === taken.takes,
    );
    if (n < 0) return Promise.resolve(false);
    this.rows[n] = { ...this.rows[n]!, ...outcome, finishedAt: at };
    return Promise.resolve(true);
  };
  filesBefore: MonthEndStore['filesBefore'] = (_market, edge, limit) =>
    Promise.resolve(
      this.rows
        .filter(
          (r) =>
            r.state === 'ready' &&
            r.purgedAt === null &&
            Temporal.Instant.compare(r.finishedAt!, edge) < 0,
        )
        .slice(0, limit)
        .map((r) => ({ id: r.id, objectKey: r.file!.objectKey })),
    );
  markPurged: MonthEndStore['markPurged'] = (_market, asked, at) => {
    const n = this.rows.findIndex((r) => r.id === asked);
    this.rows[n] = { ...this.rows[n]!, purgedAt: at };
    return Promise.resolve();
  };
  unknownKeys: MonthEndStore['unknownKeys'] = (_market, keys) =>
    Promise.resolve(keys.filter((key) => !this.rows.some((r) => r.file?.objectKey === key)));
}
