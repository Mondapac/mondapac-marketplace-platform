import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// `sellers.sellingEligibility` answers `eligible` (may sell now) and `approved` (may do business,
// although its tax registration closed it for buying; ADR-0073 decision 3.2). Every reader takes
// `eligible` unless it is named here. These checks read the sources: a new caller, or a caller that
// moves to `approved`, fails here and the review sees it.

const SRC = path.resolve(__dirname, '../../src');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });
}
const callers = sources(SRC)
  .map((file) => ({
    file: path.relative(SRC, file).split(path.sep).join('/'),
    text: readFileSync(file, 'utf8'),
  }))
  .filter(
    ({ file, text }) =>
      !file.startsWith('modules/sellers/') &&
      /\.sellingEligibility\(|\bSellingEligibilityMap\b/.test(text),
  );
/** The code without its comments and quoted words (`status: 'approved'` is not the field). */
const codeOf = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/\[\s*(['"])approved\1\s*\]/g, '.approved')
    .replace(/'[^'\n]*'/g, "''");
/** Any use of the word in code: a caller that needs another `approved` names it differently. */
const readsApproved = ({ text }: { readonly text: string }) => /\bapproved\b/.test(codeOf(text));
const namesOf = (rows: typeof callers) => rows.map(({ file }) => file).sort();

describe('who reads `approved` of the may-sell contract (ADR-0073 decision 3.2)', () => {
  // Payouts, with the reminder to finish the payout account: a seller closed for buying is still owed.
  it('is only product preparation in catalog, and payouts', () => {
    expect(namesOf(callers.filter(readsApproved))).toEqual([
      'modules/catalog/infrastructure/sellers-seller-eligibility.reader.ts',
      'modules/commission-payouts/infrastructure/sellers-seller-payout-access.ts',
      'modules/notifications/application/use-cases/send-payout-account-reminder-mail.use-case.ts',
      'modules/payments/infrastructure/sellers-seller-standing.ts',
    ]);
  });

  it.each([
    'value.approved === true',
    'return answer.get(id)?.approved;',
    'for (const [id, { approved }] of answer.value) keep(id);',
    'const { approved: sells } = found;',
    "const sells = found['approved'];",
  ])('sees the field however it is read: %s', (text) => {
    expect(readsApproved({ text })).toBe(true);
    expect(readsApproved({ text: `// ${text}\nconst state = 'approved';` })).toBe(false);
  });

  it('leaves everything a buyer meets on `eligible`', () => {
    const others = callers.filter((caller) => !readsApproved(caller));
    expect(namesOf(others)).toEqual([
      'modules/cart/infrastructure/facade-line-facts.ts',
      'modules/marketing/infrastructure/facade-referral-facts.ts',
      'modules/notifications/application/seller-first-days-flow.ts',
      'modules/pricing/infrastructure/facade-reference-sources.ts',
      'modules/search/infrastructure/facade-public-visibility.ts',
      'modules/search/infrastructure/facade-seller-eligibility.ts',
      'modules/storefront/infrastructure/facade-slide-targets.ts',
    ]);
    expect(others.every(({ text }) => /\beligible\b/.test(text))).toBe(true);
  });
});
