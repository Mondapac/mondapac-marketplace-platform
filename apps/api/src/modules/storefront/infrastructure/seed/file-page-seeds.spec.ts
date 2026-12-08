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

  it('hold only legal pages, each passing its template, with gaps for the company details', () => {
    for (const [marketId, pages] of Object.entries(seeds)) {
      for (const [key, slots] of Object.entries(pages)) {
        expect(SYSTEM_PAGES.get(key)?.legal).toBe(true);
        const template = templateOf(SYSTEM_PAGES.get(key)!.templateKey);
        let n = 0;
        const placements = placementsFrom(template, slots, () => `s-${(n += 1)}`);
        // Never publishable as written: a person fills the gaps after the lawyer's review.
        expect({ marketId, key, gaps: placeholderProblems(placements).length > 0 }).toEqual({
          marketId,
          key,
          gaps: true,
        });
      }
    }
  });

  it('has the AU Terms, Privacy policy (with automated decisions) and Seller terms drafts', () => {
    expect(Object.keys(seeds.AU ?? {}).sort()).toEqual(['privacy', 'seller-terms', 'terms']);
    const words = Object.values(textsOf(seeds.AU!.privacy)).join(' ');
    expect(words).toContain('Decisions made by our systems');
    expect(words).toContain('Decisions our systems make on their own');
    expect(words).toContain('Decisions where our systems play a large part');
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
