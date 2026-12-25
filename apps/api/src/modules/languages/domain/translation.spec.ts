import type * as SharedKernel from '@mondapac/shared-kernel';
import {
  CATALOGUE_KINDS,
  hasNewClaim,
  isPanelKind,
  judgeSave,
  KEY_KINDS,
  keyFacts,
  SITE_KINDS,
} from './translation';

// Every call of the claim check fails while this is true.
let checkFails = false;
jest.mock('@mondapac/shared-kernel', () => {
  const actual = jest.requireActual<typeof SharedKernel>('@mondapac/shared-kernel');
  return {
    ...actual,
    hasClaimWord: (text: string) => {
      if (checkFails) throw new Error('claim words are not loaded');
      return actual.hasClaimWord(text);
    },
  };
});
afterEach(() => {
  checkFails = false;
});

describe('the facts a sync stores on a key', () => {
  it.each([
    ['header.search', 'Search', { area: 'header', claimWord: false }],
    ['product.badge', 'Certified halal', { area: 'product', claimWord: true }],
    // Every text of a legal page counts, whatever it says.
    ['legal.terms.p1.b0', 'Who we are', { area: 'legal', claimWord: true }],
    ['identity.mail.welcome.subject', 'Welcome', { area: 'emails', claimWord: false }],
    ['admin-panel.payouts.title', 'Payouts', { area: 'payouts', claimWord: false }],
    ['seller-panel.catalog.badge', 'Certified halal', { area: 'catalog', claimWord: true }],
  ])('%s: %s', (key, english, facts) => {
    expect(keyFacts(key, english)).toEqual(facts);
  });
});

describe('the kinds of a key', () => {
  it('no kind is both public and of a panel, and none is forgotten', () => {
    const panels = KEY_KINDS.filter(isPanelKind);
    expect(panels).toEqual(['admin', 'seller']);
    expect([...SITE_KINDS, ...panels].sort()).toEqual([...KEY_KINDS].sort());
    for (const kind of CATALOGUE_KINDS) expect(SITE_KINDS).toContain(kind);
  });
});

describe('judging a save', () => {
  const judge = (kind: (typeof KEY_KINDS)[number], key: string, english: string, text: string) =>
    judgeSave({
      language: 'fa',
      key,
      kind,
      english,
      text,
      pluralCategories: ['one', 'other'],
      asDraft: false,
    });
  const NEW_CLAIM = ['Fresh meat', 'گوشت حلال'] as const;

  it.each(['site', 'email', 'page'] as const)('refuses a new claim word in a %s text', (kind) => {
    expect(judge(kind, 'home.meat', ...NEW_CLAIM)).toEqual({
      ok: false,
      error: [{ code: 'claim.new-claim' }],
    });
  });

  it.each([
    ['admin', 'admin-panel.catalog.meat'],
    ['seller', 'seller-panel.catalog.meat'],
  ] as const)('saves it in the %s panel, with a warning for the reader', (kind, key) => {
    expect(judge(kind, key, ...NEW_CLAIM)).toEqual({
      ok: true,
      value: { status: 'reviewed', sensitive: false },
    });
    const [english, text] = NEW_CLAIM;
    expect(hasNewClaim({ language: 'fa', kind, english, text })).toBe(true);
    expect(hasNewClaim({ language: 'fa', kind, english: 'Halal meat', text })).toBe(false);
    expect(hasNewClaim({ language: 'fa', kind, english, text: 'گوشت تازه' })).toBe(false);
    expect(hasNewClaim({ language: 'fa', kind, english, text: null })).toBe(false);
  });

  it('lets the key decide in a panel, and the claim word on the site', () => {
    const halal = ['Halal', 'حلال'] as const;
    expect(judge('site', 'product.badge', ...halal)).toMatchObject({ value: { sensitive: true } });
    expect(judge('admin', 'admin-panel.catalog.badge', ...halal)).toMatchObject({
      value: { sensitive: false, status: 'reviewed' },
    });
    expect(judge('admin', 'admin-panel.payouts.approve.title', 'Pay', 'پرداخت')).toMatchObject({
      value: { sensitive: true, status: 'needs-approval' },
    });
  });

  it("warns about the claims of the row's language, not about its ordinary words", () => {
    const warns = (english: string, text: string) =>
      hasNewClaim({ language: 'ms', kind: 'admin', english, text });
    expect(warns('Order confirmed', 'Pesanan disahkan')).toBe(false);
    expect(warns('Product', 'Produk disahkan')).toBe(true);
  });

  it('still refuses every save, a panel text too, when the claim check cannot run', () => {
    checkFails = true;
    for (const kind of KEY_KINDS) {
      expect(judge(kind, 'any.key', 'Save', 'ذخیره')).toEqual({
        ok: false,
        error: [{ code: 'claim.check-unavailable' }],
      });
    }
    expect(hasNewClaim({ language: 'fa', kind: 'admin', english: 'Save', text: 'ذخیره' })).toBe(
      true,
    );
    expect(hasNewClaim({ language: 'fa', kind: 'site', english: 'Save', text: 'ذخیره' })).toBe(
      false,
    );
  });

  it('checks placeholders in a panel text like in any other', () => {
    expect(judge('seller', 'seller-panel.x', 'Pay {amount}', 'پرداخت')).toMatchObject({
      ok: false,
      error: [{ code: 'icu.placeholder-missing' }],
    });
  });
});
