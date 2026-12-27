/** An amount as the admin and seller views give it. */
export interface MoneyView {
  readonly amountMinor: bigint;
  readonly currency: string;
}
