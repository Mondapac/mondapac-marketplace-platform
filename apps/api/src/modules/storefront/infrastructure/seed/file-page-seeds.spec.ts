import { statesPriceOrRate } from '../../domain/plan-modules';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { textsOf } from '../../application/blocked-fields';
import { placeholderProblems, placementsFrom } from '../../domain/placements';
import { SYSTEM_PAGES, templateOf } from '../../domain/templates';
import {
  DEFAULT_PAGE_SEED_DIR,
  FilePageSeeds,
  loadFilePageSeeds,
  PageSeedFileError,
} from './file-page-seeds';

const text = (words: string) => ({
  module: 'text-block',
  config: { blocks: [{ type: 'paragraph', spans: [{ text: words }] }] },
});

function dirWith(name: string, body: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'page-seed-'));
  writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  return dir;
}

const market = (marketId: string) => ({ marketId }) as never;

describe('loadFilePageSeeds', () => {
  it('reads a well-formed file and answers it per Market and page', () => {
    const seeds = new FilePageSeeds(
      loadFilePageSeeds(
        dirWith('QQ.json', { market: 'QQ', pages: { terms: { body: [text('Hello.')] } } }),
      ),
    );
    expect(seeds.forPage(market('QQ'), 'terms')?.body?.[0]?.module).toBe('text-block');
    expect(seeds.forPage(market('QQ'), 'privacy')).toBeNull();
    expect(seeds.forPage(market('RR'), 'terms')).toBeNull();
  });

  it('treats a missing directory as no starting texts', () => {
    expect(loadFilePageSeeds(path.join(tmpdir(), 'no-such-page-seed-dir'))).toEqual({});
  });

  it.each([
    ['broken JSON', '{ not json'],
    ['another Market', { market: 'RR', pages: {} }],
    ['an unknown page', { market: 'QQ', pages: { nope: { body: [text('x')] } } }],
    ['a locked page', { market: 'QQ', pages: { checkout: { content: [text('x')] } } }],
    ['an unknown slot', { market: 'QQ', pages: { terms: { side: [text('x')] } } }],
    ['a module the slot refuses', { market: 'QQ', pages: { terms: { faq: [text('x')] } } }],
    [
      'a setting its module refuses',
      {
        market: 'QQ',
        pages: { terms: { body: [{ module: 'text-block', config: { html: '<b>' } }] } },
      },
    ],
    ['too few modules in a slot', { market: 'QQ', pages: { terms: { body: [] } } }],
  ])('refuses a file with %s', (_why, body) => {
    expect(() => loadFilePageSeeds(dirWith('QQ.json', body))).toThrow();
  });

  it('names the file and the reason', () => {
    expect(() =>
      loadFilePageSeeds(dirWith('QQ.json', { market: 'QQ', pages: { nope: { body: [] } } })),
    ).toThrow(PageSeedFileError);
  });
});

describe('the checked-in starting texts', () => {
  const seeds = loadFilePageSeeds();

  const placementsOf = (key: string, slots: Parameters<typeof placementsFrom>[1]) => {
    let n = 0;
    return placementsFrom(
      templateOf(SYSTEM_PAGES.get(key)!.templateKey),
      slots,
      () => `s-${(n += 1)}`,
    );
  };

  it('keeps the legal and plan pages unpublishable (gaps) and the other pages ready to publish', () => {
    for (const [marketId, pages] of Object.entries(seeds)) {
      for (const [key, slots] of Object.entries(pages)) {
        const legal = SYSTEM_PAGES.get(key)!.legal;
        // A plan page waits for its programs and the answers of its questions.
        const plans = SYSTEM_PAGES.get(key)!.templateKey === 'system.membership';
        if (!plans) expect(SYSTEM_PAGES.get(key)?.templateKey).toBe('system.info');
        // A legal page waits for the lawyer and the company details; a help page has no gap.
        expect({
          marketId,
          key,
          gaps: placeholderProblems(placementsOf(key, slots)).length > 0,
        }).toEqual({ marketId, key, gaps: legal || plans });
      }
    }
  });

  it('has the AU Terms, Privacy policy (with automated decisions), Cookie policy and Seller terms drafts', () => {
    const legal = Object.keys(seeds.AU ?? {}).filter((key) => SYSTEM_PAGES.get(key)?.legal);
    expect(legal.sort()).toEqual(['cookies', 'privacy', 'seller-terms', 'terms']);
    const words = Object.values(textsOf(seeds.AU!.privacy)).join(' ');
    expect(words).toContain('Decisions made by our systems');
    expect(words).toContain('Decisions our systems make on their own');
    expect(words).toContain('Decisions where our systems play a large part');
  });

  it('keeps the AU Cookie policy a draft until a person has removed the DRAFT line', () => {
    const texts = Object.values(textsOf(seeds.AU!.cookies)).join(' ');
    expect(texts).toContain('{{DRAFT. Check this text once more');
  });

  it('names in the AU legal drafts the periods the software keeps', () => {
    const market = JSON.parse(
      readFileSync(path.join(DEFAULT_PAGE_SEED_DIR, '..', 'markets', 'AU.json'), 'utf8'),
    ) as {
      commissionPayouts: { payoutTerms: { holdDaysCarrier: number; holdDaysSellerClick: number } };
      identity: { erasedEmailMarkDays: number };
      sellers: { applicationRetention: { unfinishedMonths: number; rejectedMonths: number } };
    };
    const words = (key: string) => JSON.stringify(seeds.AU![key]);
    // A draft and the software change together: the buyer reads one, the job follows the other.
    expect(words('privacy')).toContain(
      `up to ${market.identity.erasedEmailMarkDays} days. The mark does not show the address.`,
    );
    const terms = market.commissionPayouts.payoutTerms;
    expect(words('seller-terms')).toContain(
      `${terms.holdDaysCarrier} days when the courier confirms the delivery, or ${terms.holdDaysSellerClick} days when you confirm it yourself`,
    );
    // The default of customers' DEFAULT_ACCOUNT_DELETION_SETTINGS (its own spec pins it to 90).
    expect(words('privacy')).toContain('are erased 90 days later');
    const { unfinishedMonths, rejectedMonths } = market.sellers.applicationRetention;
    expect(words('privacy')).toContain(
      `about ${unfinishedMonths} months after you last worked on an application you didn't finish, and about ${rejectedMonths} months after you last worked on one we didn't approve`,
    );
    // The law rule `area-waiting-list` starts at 12 months in every Market (law-rule-market.ts).
    expect(words('privacy')).toContain('or after about 12 months if your area is still closed');
  });

  it('finds a gap inside a list too, so a page with one is not published', () => {
    // The open gaps of the Privacy policy sit in lists; without the DRAFT line they still count.
    const slots = JSON.parse(
      JSON.stringify(seeds.AU!.privacy).replace(/\{\{DRAFT[^}]*\}\}/, 'Approved.'),
    ) as Parameters<typeof placementsFrom>[1];
    expect(JSON.stringify(slots)).not.toContain('{{DRAFT');
    expect(placeholderProblems(placementsOf('privacy', slots)).length).toBeGreaterThan(0);
  });

  it('says in the AU legal drafts what is not in use yet', () => {
    const paragraphs = (key: string) => JSON.stringify(seeds.AU![key]);
    // Remove a line here, and in the text, only in the change that switches the thing on.
    expect(paragraphs('terms')).toMatch(/Not in use yet: we will start to issue these invoices/);
    expect(paragraphs('terms')).toMatch(/Taking back store credit for this reason is not in use/);
    expect(paragraphs('seller-terms')).toMatch(/Not in use yet: we will tell you before we issue/);
    expect(paragraphs('seller-terms')).toMatch(/after 60 days are not in use yet/);
    expect(paragraphs('seller-terms')).toMatch(/The warning is not in use yet/);
    expect(paragraphs('seller-terms')).toMatch(/The stop of sales is not in use yet/);
  });

  it('starts the AU plan pages in the order of the design, with no program and no number', () => {
    const modules = (key: string) =>
      Object.values(seeds.AU![key] as Record<string, readonly { module: string }[]>)
        .flat()
        .map((entry) => entry.module);
    expect(modules('club')).toEqual([
      'banner',
      'my-membership',
      'plan-cards',
      'plan-comparison',
      'plan-calculator',
      'faq',
    ]);
    expect(modules('sell-plans')).toEqual([
      'banner',
      'plan-cards',
      'plan-calculator',
      'text-block',
      'plan-comparison',
      'faq',
    ]);
    for (const key of ['club', 'sell-plans']) {
      expect(JSON.stringify(seeds.AU![key])).not.toContain('programId');
      for (const text of Object.values(textsOf(seeds.AU![key]))) {
        expect(statesPriceOrRate(text)).toBe(false);
      }
    }
  });

  it('has the AU help and company pages, ready to publish', () => {
    const open = Object.keys(seeds.AU ?? {}).filter(
      (key) =>
        SYSTEM_PAGES.get(key)?.templateKey === 'system.info' && !SYSTEM_PAGES.get(key)?.legal,
    );
    expect(open.sort()).toEqual([
      'about',
      'help',
      'help-certificates',
      'help-contact',
      'help-delivery',
      'help-returns',
      'seller-guidelines',
    ]);
    expect(seeds.AU!.help!.faq?.[0]?.module).toBe('faq');
  });

  it('says on Certificate labels that the platform reviews certificates and issues none', () => {
    const words = Object.values(textsOf(seeds.AU!['help-certificates'])).join(' ');
    expect(words).toContain('our team has reviewed it');
    expect(words).toContain('Mondapac does not issue certificates');
  });

  it('says on Returns what Terms section 8 says: no change-of-mind returns for food', () => {
    const terms = Object.values(textsOf(seeds.AU!.terms)).join(' ');
    const returns = Object.values(textsOf(seeds.AU!['help-returns'])).join(' ');
    const rule =
      "Food can't be returned because you changed your mind, unless the seller's product page says it accepts such returns";
    expect(terms).toContain(rule);
    expect(returns).toContain(rule);
    expect(returns).toContain(
      'guarantees that cannot be excluded under the Australian Consumer Law',
    );
    expect(returns).toContain('only if you ask for it');
  });

  it('never uses the word halal (certificates are reviewed by the platform)', () => {
    expect(JSON.stringify(seeds).toLowerCase()).not.toContain('halal');
  });
});

describe('placeholderProblems', () => {
  it('names each switched-on module that still holds a {{...}} gap', () => {
    const template = templateOf('system.info');
    let n = 0;
    const placements = placementsFrom(
      template,
      {
        body: [
          text('Fine.') as never,
          text('Run by {{Legal entity name}}.') as never,
          text('ABN {{ABN}}') as never,
        ],
      },
      () => `p-${(n += 1)}`,
    );
    expect(placeholderProblems(placements)).toEqual([
      { path: 'slots.body[1]', code: 'placeholder' },
      { path: 'slots.body[2]', code: 'placeholder' },
    ]);
    const off = {
      ...placements,
      body: placements.body!.map((p, i) => (i === 0 ? p : { ...p, enabled: false })),
    };
    expect(placeholderProblems(off)).toEqual([]);
  });

  it('leaves single braces alone', () => {
    const template = templateOf('system.info');
    const placements = placementsFrom(
      template,
      { body: [text('Who is {we}?') as never] },
      () => 'p',
    );
    expect(placeholderProblems(placements)).toEqual([]);
  });
});
