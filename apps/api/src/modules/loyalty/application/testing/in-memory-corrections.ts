import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PointCorrection } from '../../domain/corrections';
import type { CorrectionsRepository, LiabilityAlert } from '../ports/corrections.repository';

/** {@link CorrectionsRepository} of one Market in memory, for the use-case tests. */
export class InMemoryCorrections implements CorrectionsRepository {
  readonly rows: PointCorrection[] = [];
  /** By `admin:month`. */
  readonly months = new Map<string, number>();
  level: LiabilityAlert = { version: 0, currency: null, levelMinor: null };

  findByKey(_market: MarketContext, accountId: Id<'Account'>, requestKey: string) {
    const found = this.rows.find(
      (row) => row.accountId === accountId && row.requestKey === requestKey,
    );
    return Promise.resolve(found ?? null);
  }

  usedForBuyer(_market: MarketContext, accountId: Id<'Account'>, month: string) {
    return Promise.resolve(
      this.rows
        .filter((row) => row.accountId === accountId && row.month === month)
        .filter(({ systemRequestId }) => systemRequestId === null)
        .reduce((total, { points }) => total + Math.abs(points), 0),
    );
  }

  usedByAdmin(_market: MarketContext, adminId: Id<'Account'>, month: string) {
    return Promise.resolve(this.months.get(`${adminId}:${month}`) ?? 0);
  }

  async takeFromMonth(
    market: MarketContext,
    adminId: Id<'Account'>,
    month: string,
    points: number,
    limit: number,
  ) {
    const used = await this.usedByAdmin(market, adminId, month);
    if (used + points > limit) return false;
    this.months.set(`${adminId}:${month}`, used + points);
    return true;
  }

  add(_market: MarketContext, correction: PointCorrection) {
    this.rows.push(correction);
    return Promise.resolve();
  }

  forgetNotes(_market: MarketContext, accountId: Id<'Account'>) {
    this.rows.forEach((row, index) => {
      if (row.accountId === accountId) this.rows[index] = { ...row, note: null };
    });
    return Promise.resolve();
  }

  alert() {
    return Promise.resolve(this.level);
  }

  setAlert(_market: MarketContext, alert: LiabilityAlert) {
    if (alert.version !== this.level.version + 1) return Promise.resolve(false);
    this.level = alert;
    return Promise.resolve(true);
  }
}
