import { statesPriceOrRate } from '../../domain/plan-modules';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { textsOf } from '../../application/blocked-fields';
import { placeholderProblems, placementsFrom } from '../../domain/placements';
import { SYSTEM_PAGES, templateOf } from '../../domain/templates';
import { FilePageSeeds, loadFilePageSeeds, PageSeedFileError } from './file-page-seeds';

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

  it('keeps the AU Cookie policy a draft until a lawyer has approved it', () => {
    const texts = Object.values(textsOf(seeds.AU!.cookies)).join(' ');
    expect(texts).toContain('DRAFT for legal review.');
    expect(texts).toContain("{{Lawyer's approval");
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
