// The seller's culture memberships (GET sellers/admin/:sellerId/cultures). Plain module, no
// 'use client': the seller page (a server component) calls these.
export const culturesPath = (sellerId: string): string => `sellers/admin/${sellerId}/cultures`;

export const cultureDecisionPath = (sellerId: string, cultureId: string): string =>
  `sellers/admin/${sellerId}/cultures/${cultureId}/decision`;

export interface SellerCulture {
  readonly cultureId: string;
  readonly cultureCode: string;
  /** Name by locale; empty when the culture cannot be read. */
  readonly names: Readonly<Record<string, string>>;
  readonly cultureStatus: string;
  readonly requiredCertificationType: string | null;
  readonly status: string;
  readonly reason: string | null;
  readonly requestedAt: string;
  readonly decidedAt: string | null;
  readonly needsCertificate: boolean;
  /** 'not-required' | 'held' | 'missing' | 'unavailable' (reviewer lists only). */
  readonly certificate?: string;
  readonly version: number;
}

export interface SellerCultures {
  readonly cultures: readonly SellerCulture[];
}
