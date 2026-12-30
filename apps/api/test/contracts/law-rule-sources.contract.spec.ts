import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// Law and tax rules (ADR-0076): the Market file holds only the starting value of a rule. Code that reads
// it there would go on with the old number after an admin changed the rule, so only the adapter does.

const SRC = join(__dirname, '../../src');
/** Every key of the Market file that is a rule's starting value; a new rule adds its own. */
const STARTING_KEYS = new RegExp(
  `\\b(${[
    ...['limitsMinor', 'yearStartMonth', 'taxEvidenceRetentionDays', 'applicationRetention'],
    ...['signInRecordRetentionDays', 'unverifiedAccountRetentionDays', 'erasedEmailMarkDays'],
    ...[
      'platformDiscountEffect',
      'marketingMail',
      'sellerRegistrationWarning',
      'taxRegistrationGate',
      'accountingPackageRetentionYears',
      'ownCostsTax',
    ],
  ].join(
    '|',
  )})\\b|\\btax\\??\\.commissionTaxMethod\\b|\\bpromotions\\??\\.wasPrice\\b|\\bwasPrice\\??\\.(?:windowDays|minDaysAtPrice)\\b`,
);
/** Where the key is declared, where it becomes a starting value, and pages that show the rule in force. */
const MAY_NAME = [
  // These three read its `purge` switch only.
  'modules/sellers/infrastructure/market-drafting-switch.ts',
  'modules/sellers/infrastructure/rule-application-retention.ts',
  'modules/sellers/infrastructure/seller-retention-counters.ts',
  'modules/settings/application/tax-settings.ts',
  'modules/settings/infrastructure/law-rule-market.ts',
  'modules/settings/presentation/tax-settings.dto.ts',
  'modules/settings/settings.module.ts',
  'platform/market-config/market-config.ts',
];

const files = () =>
  readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
    .filter((file) => !file.startsWith('generated'))
    .map((file) => join(SRC, file));

it('reads the starting value of a law and tax rule in one place only', () => {
  const naming = files()
    .filter((file) =>
      STARTING_KEYS.test(readFileSync(file, 'utf8').replace(/^\s*(\/\/|\/?\*).*$/gm, '')),
    )
    .map((file) => relative(SRC, file).replaceAll('\\', '/'));
  expect(naming.sort()).toEqual(MAY_NAME);
});

// It answers any admin, without the key of the rules page: a new caller brings a key of its own.
it('gives the past of a rule to one caller, behind the key of the Tax report', () => {
  const callers = files()
    .filter((file) => /\blawRuleTimeline\b/.test(readFileSync(file, 'utf8')))
    .map((file) => relative(SRC, file).replaceAll('\\', '/'))
    .filter((file) => !file.startsWith('modules/settings/'));
  expect(callers).toEqual(['modules/reporting/infrastructure/facade-own-tax-sources.ts']);
});
