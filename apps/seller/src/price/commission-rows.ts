/** The commission of a sample sale and the tax on it, as the API answers them. */
export interface SampleCommission {
  readonly commissionRateBps: number;
  readonly commissionMinor: string;
  /** Null: no tax applies to the commission now. */
  readonly commissionTaxRateBps: number | null;
  /** The tax is inside the rate of the commission, not added to it. */
  readonly commissionTaxIncluded: boolean;
  readonly commissionTaxMinor: string;
}

export interface CommissionRow {
  readonly key: 'commission' | 'commission-included' | 'commission-tax';
  readonly rateBps: number;
  readonly minor: string;
}

/**
 * The lines that take the commission off a sample sale. A tax on top has a line of its own; one inside the
 * rate is part of the commission's line, so the amount beside a rate is always what that rate makes.
 */
export function commissionRows(sale: SampleCommission): readonly CommissionRow[] {
  const { commissionRateBps: rateBps, commissionMinor: minor, commissionTaxRateBps } = sale;
  if (commissionTaxRateBps === null) return [{ key: 'commission', rateBps, minor }];
  if (sale.commissionTaxIncluded) {
    const taken = (BigInt(minor) + BigInt(sale.commissionTaxMinor)).toString();
    return [{ key: 'commission-included', rateBps, minor: taken }];
  }
  return [
    { key: 'commission', rateBps, minor },
    { key: 'commission-tax', rateBps: commissionTaxRateBps, minor: sale.commissionTaxMinor },
  ];
}
