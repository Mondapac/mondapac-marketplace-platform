import { mintMarketContext, parseMarketId, type MarketContext } from '@mondapac/shared-kernel';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import {
  companyLineOf,
  type MailCompanyDetails,
} from '../src/platform/mail/layout/company-details';
import { mailLayoutSettings } from '../src/platform/mail/layout/laid-out-mail-transport';
import type { MailMessage } from '../src/platform/mail/mail-transport';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './support/test-config';

// Footer management phase 4: the mail footer's company line comes from Settings › General ›
// Business details once a legal name is set there; the configured line stands until then.
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const DETAILS: MailCompanyDetails = {
  legalName: 'MONDA PAC PTY LTD',
  businessNumber: '66703524752',
  address: {
    street: 'U 10 80 Hornibrook Esp',
    city: 'Clontarf',
    state: 'QLD',
    postcode: '4019',
    country: 'AU',
  },
};
const ABN = { label: 'ABN', groups: [2, 3, 3, 3] };

function messageIn(code: string): MailMessage {
  const id = parseMarketId(code);
  if (!id.ok) throw new Error(code);
  return {
    marketId: id.value,
    to: 'someone@example.test',
    from: { address: 'no-reply@example.test', name: 'Mondapac' },
    subject: 'Hello',
    text: 'Hello',
    family: 'account',
  } as unknown as MailMessage;
}

const contextOf = (message: MailMessage): MarketContext =>
  mintMarketContext(message.marketId, PLATFORM_TENANT_ID);

describe('companyLineOf', () => {
  it('writes the legal name, the grouped number and the address', () => {
    expect(companyLineOf(DETAILS, ABN, 'AU')).toBe(
      'MONDA PAC PTY LTD · ABN 66 703 524 752 · U 10 80 Hornibrook Esp, Clontarf QLD 4019',
    );
  });

  it('names the country when it is not the Market’s own', () => {
    expect(companyLineOf(DETAILS, ABN, 'NZ')).toBe(
      'MONDA PAC PTY LTD · ABN 66 703 524 752 · U 10 80 Hornibrook Esp, Clontarf QLD 4019, Australia',
    );
  });

  it('leaves out the number without a format, groups nothing of another length, and no address', () => {
    expect(companyLineOf(DETAILS, null, 'AU')).toBe(
      'MONDA PAC PTY LTD · U 10 80 Hornibrook Esp, Clontarf QLD 4019',
    );
    expect(companyLineOf({ ...DETAILS, businessNumber: '1234', address: null }, ABN, 'AU')).toBe(
      'MONDA PAC PTY LTD · ABN 1234',
    );
    expect(companyLineOf({ ...DETAILS, businessNumber: null, address: null }, ABN, 'AU')).toBe(
      'MONDA PAC PTY LTD',
    );
  });
});

describe.each(TEST_MARKET_IDS.map(String))('mailLayoutSettings in market %s', (code) => {
  const message = messageIn(code);
  const configured = markets.get(message.marketId).mailLayout?.companyLine ?? null;

  it('keeps the configured line while Business details has no legal name', async () => {
    const settings = await mailLayoutSettings(markets, message, {
      details: { read: () => Promise.resolve(null) },
      marketOf: contextOf,
    });
    expect(settings.companyLine).toBe(configured);
  });

  it('keeps the configured line when the store cannot be read or the Market is not hosted', async () => {
    const failing = await mailLayoutSettings(markets, message, {
      details: { read: () => Promise.reject(new Error('down')) },
      marketOf: contextOf,
    });
    expect(failing.companyLine).toBe(configured);
    const notHosted = await mailLayoutSettings(markets, message, {
      details: { read: () => Promise.resolve(DETAILS) },
      marketOf: () => null,
    });
    expect(notHosted.companyLine).toBe(configured);
  });

  it('builds the line from Business details once a legal name is set, for this Market only', async () => {
    const asked: string[] = [];
    const settings = await mailLayoutSettings(markets, message, {
      details: {
        read: (market) => {
          asked.push(market.marketId);
          return Promise.resolve(DETAILS);
        },
      },
      marketOf: contextOf,
    });
    expect(asked).toEqual([code]);
    expect(settings.companyLine).toMatch(/^MONDA PAC PTY LTD · /u);
    expect(settings.companyLine).toContain('U 10 80 Hornibrook Esp, Clontarf QLD 4019');
  });
});
