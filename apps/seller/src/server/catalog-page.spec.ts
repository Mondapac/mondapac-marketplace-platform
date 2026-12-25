import { describe, expect, it, vi } from 'vitest';
import type { ProductOptions } from '../catalog/types.ts';
import type { SellerSession } from './session.ts';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

import { beforeApprovalOf } from './catalog-page.ts';

const sessionOf = (sellerAccessState: string) => ({ sellerAccessState }) as SellerSession;
const optionsOf = (beforeApproval?: ProductOptions['beforeApproval']) =>
  ({ beforeApproval }) as ProductOptions;
const PREPARES = { products: 1, maxProducts: 20 };

describe('beforeApprovalOf', () => {
  it('answers what a waiting seller may prepare, and null for an approved one', () => {
    expect(beforeApprovalOf(sessionOf('pending'), optionsOf(PREPARES))).toBe(PREPARES);
    expect(beforeApprovalOf(sessionOf('approved'), optionsOf(PREPARES))).toBeNull();
    expect(beforeApprovalOf(sessionOf('approved'), optionsOf(null))).toBeNull();
  });

  it.each([undefined, null])('sends a waiting seller who may not prepare to setup (%s)', (none) => {
    expect(() => beforeApprovalOf(sessionOf('pending'), optionsOf(none))).toThrow(
      'redirect /account-setup',
    );
  });
});
