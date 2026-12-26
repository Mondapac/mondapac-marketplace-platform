import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_FOOTER } from '../../domain/footer';
import {
  FileFooterDefaults,
  FooterDefaultsFileError,
  loadFileFooterDefaults,
} from './file-footer-defaults';

function dirWith(name: string, body: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'footer-defaults-'));
  writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  return dir;
}

const market = (marketId: string) => ({ marketId }) as never;

describe('loadFileFooterDefaults', () => {
  it("reads a Market's default footer; any other Market gets the built-in one", () => {
    const own = { ...DEFAULT_FOOTER, about: { text: 'Local food in QQ.' } };
    const defaults = new FileFooterDefaults(
      loadFileFooterDefaults(dirWith('QQ.json', { market: 'QQ', document: own })),
    );
    expect(defaults.forMarket(market('QQ')).about.text).toBe('Local food in QQ.');
    expect(defaults.forMarket(market('RR'))).toEqual(DEFAULT_FOOTER);
  });

  it('treats a missing directory as no Market defaults', () => {
    expect(loadFileFooterDefaults(path.join(tmpdir(), 'no-such-footer-defaults-dir'))).toEqual({});
  });

  it.each([
    ['broken JSON', '{ not json'],
    ['another Market', { market: 'RR', document: DEFAULT_FOOTER }],
    ['an unknown field', { market: 'QQ', document: DEFAULT_FOOTER, extra: 1 }],
    [
      'a text with markup',
      { market: 'QQ', document: { ...DEFAULT_FOOTER, about: { text: '<b>x</b>' } } },
    ],
    ['no document', { market: 'QQ' }],
  ])('refuses %s, so the start-up stops', (_name, body) => {
    expect(() => loadFileFooterDefaults(dirWith('QQ.json', body))).toThrow(FooterDefaultsFileError);
  });

  it("checks in the launch Market's footer (design section 5) and keeps Market words out of the built-in one", () => {
    const defaults = new FileFooterDefaults();
    const au = defaults.forMarket(market('AU'));
    expect(au.trustBar.items.map((item) => item.title)).toContain('Prices include any GST');
    expect(au.about.text).toMatch(/^Brisbane's local food sellers/u);
    const builtIn = JSON.stringify(DEFAULT_FOOTER);
    for (const word of ['GST', 'Brisbane', 'Stripe', 'Australia', 'ABN']) {
      expect(builtIn).not.toContain(word);
    }
  });
});
