import { mintMarketContext, parseMarketId, type MarketContext } from '@mondapac/shared-kernel';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { Logger } from '@nestjs/common';
import {
  companyLineOf,
  rememberedFor,
  type MailCompanyDetails,
} from '../src/platform/mail/layout/company-details';
import { readMailText } from '../src/platform/mail/layout/mail-document';
import { renderHtml, renderPlainText } from '../src/platform/mail/layout/render-mail';
import {
  mailLayoutSettings,
  mailSenderIdentity,
} from '../src/platform/mail/layout/laid-out-mail-transport';
import type { MailMessage, MailSendError } from '../src/platform/mail/mail-transport';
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

const contextOf = (message: Pick<MailMessage, 'marketId'>): MarketContext =>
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
  const layout = markets.get(message.marketId).mailLayout;
  const configured = layout?.companyLine ?? null;
  afterEach(() => jest.restoreAllMocks());

  it("reads the Market's tracking hosts, and none where it lists none", async () => {
    const settings = await mailLayoutSettings(markets, message);
    // AU delivers with outside carriers; ZZ has a mail layout and lists none.
    expect(settings.trackingHosts.includes('auspost.com.au')).toBe(code === 'AU');
    expect(settings.trackingHosts).toEqual(layout?.trackingHosts ?? []);
  });

  it('keeps the configured line while Business details has no legal name', async () => {
    const settings = await mailLayoutSettings(markets, message, {
      details: { read: () => Promise.resolve(null) },
      marketOf: contextOf,
    });
    expect(settings.companyLine).toBe(configured);
  });

  it('keeps the configured line and logs the Market when the store cannot be read', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    class NestedUnitOfWorkError extends Error {
      override readonly name = 'NestedUnitOfWorkError';
    }
    const failing = await mailLayoutSettings(markets, message, {
      details: { read: () => Promise.reject(new NestedUnitOfWorkError('secret detail')) },
      marketOf: contextOf,
    });
    expect(failing.companyLine).toBe(configured);
    if (layout === undefined) {
      expect(warn).not.toHaveBeenCalled();
    } else {
      expect(warn).toHaveBeenCalledWith({
        msg: 'mail.company-line.read-failed',
        marketId: message.marketId,
        error: 'NestedUnitOfWorkError',
      });
      expect(JSON.stringify(warn.mock.calls)).not.toContain('secret detail');
    }
  });

  it('keeps the configured line when the Market is not hosted', async () => {
    const notHosted = await mailLayoutSettings(markets, message, {
      details: { read: () => Promise.resolve(DETAILS) },
      marketOf: () => null,
    });
    expect(notHosted.companyLine).toBe(configured);
  });

  it('builds the line from Business details for this Market only, and none without a mail frame', async () => {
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
    if (layout === undefined) {
      // A Market that lays out no mail frame gets no company line, as before.
      expect(asked).toEqual([]);
      expect(settings.companyLine).toBeNull();
    } else {
      expect(asked).toEqual([code]);
      expect(settings.companyLine).toMatch(/^MONDA PAC PTY LTD · /u);
      expect(settings.companyLine).toContain('U 10 80 Hornibrook Esp, Clontarf QLD 4019');
    }
  });
});

describe.each(TEST_MARKET_IDS.map(String))(
  'the sender of a marketing mail in market %s',
  (code) => {
    const message = { ...messageIn(code), family: 'marketing' as const };
    const market = contextOf(message);
    afterEach(() => jest.restoreAllMocks());
    const both = async (read: () => Promise<MailCompanyDetails | null>) => {
      const refused = await mailLayoutSettings(markets, message, {
        details: { read },
        marketOf: contextOf,
      }).then(
        (settings) => settings.companyLine,
        (error: unknown) => (error as MailSendError).code,
      );
      return [await mailSenderIdentity(markets, { read }).isIdentified(market), refused];
    };

    it('is identified by Business details with a name, a number and an address, and shown so', async () => {
      const [identified, line] = await both(() => Promise.resolve(DETAILS));
      expect(identified).toBe(true);
      expect(line).toContain('MONDA PAC PTY LTD · ');
      expect(line).toContain(code === 'AU' ? 'ABN 66 703 524 752' : 'ZBN 6670 3524 752');
      expect(line).toContain('Clontarf QLD 4019');
    });

    it('refuses the mail while a part is missing or unreadable; the configured line never counts', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      for (const read of [
        () => Promise.resolve(null),
        () => Promise.resolve({ ...DETAILS, businessNumber: null }),
        () => Promise.resolve({ ...DETAILS, address: null }),
        () => Promise.reject(new Error('down')),
      ]) {
        expect(await both(read)).toEqual([false, 'mail.transport-unconfigured']);
      }
    });
  },
);

describe('the built line in the laid-out mail', () => {
  it('is escaped in the HTML part and unchanged in the plain text', () => {
    const line = companyLineOf(
      { legalName: "Smith & O'Brien PTY LTD", businessNumber: null, address: null },
      ABN,
      'AU',
    );
    const settings = {
      locale: 'en-AU',
      html: true,
      assetBaseUrl: 'https://example.test/email',
      supportEmail: null,
      companyLine: line,
      linkOrigins: ['https://example.test'],
      trackingHosts: [],
    };
    const doc = readMailText('Hello', 'account', 'Hello');
    const html = renderHtml(doc, 'Hello', settings, undefined) ?? '';
    expect(html).toContain('Smith &amp; O&#39;Brien PTY LTD');
    expect(html).not.toContain("Smith & O'Brien");
    expect(renderPlainText(doc, settings)).toContain("Smith & O'Brien PTY LTD");
  });
});

describe('rememberedFor', () => {
  it('reads each Market once within the time, again after it, and never keeps a failure', async () => {
    let at = 0;
    let reads = 0;
    let fail = false;
    const source = rememberedFor(
      {
        read: () => {
          reads += 1;
          return fail ? Promise.reject(new Error('down')) : Promise.resolve(DETAILS);
        },
      },
      60_000,
      () => at,
    );
    const au = mintMarketContext(messageIn('AU').marketId, PLATFORM_TENANT_ID);
    await source.read(au);
    at = 59_999;
    await source.read(au);
    expect(reads).toBe(1);
    at = 60_000;
    fail = true;
    await expect(source.read(au)).rejects.toThrow('down');
    fail = false;
    await source.read(au);
    expect(reads).toBe(3);
  });
});
