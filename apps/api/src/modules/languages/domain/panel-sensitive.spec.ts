import { PANEL_KEY_PREFIX, PANELS, panelOfKey } from '@mondapac/translation-kit';
import { MANIFEST } from '@mondapac/translation-kit/manifest';
import { isSensitivePanelKey, PANEL_SENSITIVE_PREFIXES } from './panel-sensitive';

const keysOf = (panel: (typeof PANELS)[number]): readonly string[] =>
  MANIFEST.keys
    .filter((entry) => entry.kind === panel)
    .map((entry) => entry.key.slice(PANEL_KEY_PREFIX[panel].length));

describe.each(PANELS)('the sensitive texts of the %s panel', (panel) => {
  const keys = keysOf(panel);
  const sensitive = (key: string) => isSensitivePanelKey(PANEL_KEY_PREFIX[panel] + key);

  it('names only prefixes that the panel has: a renamed section must not leave the list', () => {
    const unused = Object.values(PANEL_SENSITIVE_PREFIXES[panel])
      .flat()
      .filter((prefix) => !keys.some((key) => key.startsWith(prefix)));
    expect(unused).toEqual([]);
  });

  it('is a small part of the panel, not most of it', () => {
    const count = keys.filter(sensitive).length;
    expect(count).toBeGreaterThan(keys.length / 50);
    expect(count).toBeLessThan(keys.length / 5);
  });

  it('holds the whole of every dialog that deletes or removes', () => {
    const titles = keys.filter((key) => /(?:^|[.-])(?:delete|remove)[.-]title$/u.test(key));
    expect(titles.length).toBeGreaterThan(5);
    for (const title of titles) {
      const dialog = title.slice(0, -'title'.length);
      expect(keys.filter((key) => key.startsWith(dialog) && !sensitive(key))).toEqual([]);
    }
  });
});

describe('the English of the panels', () => {
  // The key of a dialog does not always say what it does; its question does.
  const QUESTIONS = [
    /^(?:Delete|Remove|Erase)\b.*\?$/u,
    /\bpayout(?: hold)?s?\b.*\?$/iu,
    /\b(?:delete|remove)[sd]?\b.*\bpermanently\b|\bpermanently (?:delete|remove)/iu,
  ];
  // Questions that decide nothing: titles of the help and headings that only ask.
  const DECIDES_NOTHING = /-panel\.help\./u;

  it('has no question about deleting or about payouts outside the list', () => {
    const missed = MANIFEST.keys.filter(
      (entry) =>
        panelOfKey(entry.key) !== null &&
        !DECIDES_NOTHING.test(entry.key) &&
        QUESTIONS.some((question) => question.test(entry.english)) &&
        !isSensitivePanelKey(entry.key),
    );
    expect(missed.map((entry) => `${entry.key}: ${entry.english}`)).toEqual([]);
  });
});

describe('isSensitivePanelKey', () => {
  it.each([
    ['admin-panel.account-deletion.buyer.dialog.title', true],
    ['admin-panel.ship-to-retention.confirm.yes', true],
    ['admin-panel.catalog.productForm.discard.title', true],
    ['admin-panel.payouts.seller.holds.list.dialog.release.title', true],
    ['admin-panel.payouts.list.hold.place.title', true],
    ['admin-panel.certificates.review.scope.title', true],
    ['seller-panel.certification.review.title', true],
    ['seller-panel.certification.withdraw.title', true],
    ['seller-panel.catalog.edit.food-verify.confirm', true],
    ['seller-panel.certification.form.declaration.text', true],
    ['seller-panel.payouts.held.title', true],
    ['admin-panel.certificates.review.decision.approve', true],
    ['admin-panel.refund-limits.market.title', true],
    ['admin-panel.law-rules.rule.tax-status-evidence.effect-shorter', true],
    ['admin-panel.brand-new-page.delete-title', true],
    ['admin-panel.brand-new-page.remove.body', true],
    // Taking a filter off a list deletes nothing.
    ['seller-panel.orders.list.chip-remove', false],
    ['seller-panel.orders.list.filter.remove', false],
    ['admin-panel.history-action.removed', false],
    ['admin-panel.payouts.list.col.status', false],
    ['admin-panel.nav.home', false],
    // The site keeps its own rule, whatever a key is called.
    ['seller.payouts.held.title', false],
    ['cart.remove', false],
    ['page.help.remove', false],
  ])('%s: %s', (key, expected) => {
    expect(isSensitivePanelKey(key)).toBe(expected);
    expect(panelOfKey(key) === null && expected).toBe(false);
  });
});
