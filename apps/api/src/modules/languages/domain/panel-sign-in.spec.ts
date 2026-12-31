import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PANEL_KEY_PREFIX, PANELS, type Panel } from '@mondapac/translation-kit';
import { MANIFEST } from '@mondapac/translation-kit/manifest';
import { PANEL_SIGN_IN_PREFIXES, signInKeyPrefixes } from './panel-sign-in';

// The one list of panel texts that are public. It must hold every text the pages before sign-in show
// (or a visitor reads half a page in English) and nothing of the pages behind them.

const APPS = join(__dirname, '../../../../../../apps');
const filesUnder = (path: string): string[] =>
  statSync(path).isFile()
    ? [path]
    : readdirSync(path).flatMap((name) => filesUnder(join(path, name)));

const SECTIONS: Readonly<Record<Panel, readonly string[]>> = {
  admin: [
    'identity.accept',
    'identity.check-email',
    'identity.common',
    'identity.enrol',
    'identity.error',
    'identity.forgot-password',
    'identity.link',
    'identity.reset-password',
    'identity.sign-in',
    'identity.two-step',
    'panel',
    'route',
    'showcase',
  ],
  seller: [
    'identity.accept',
    'identity.check-email',
    'identity.common',
    'identity.confirm-email',
    'identity.confirm-reset',
    'identity.error',
    'identity.forgot-password',
    'identity.link',
    'identity.reset-password',
    'identity.sign-in',
    'identity.sign-up',
    'identity.stop-reminders',
    'identity.two-step',
    'panel',
    'route',
    'showcase',
    'support-view',
  ],
};

describe.each(PANELS)('the public texts of the %s panel', (panel) => {
  const prefix = PANEL_KEY_PREFIX[panel];
  const keys = MANIFEST.keys
    .filter((entry) => entry.kind === panel)
    .map((entry) => entry.key.slice(prefix.length));
  const isPublic = (key: string): boolean =>
    signInKeyPrefixes(panel).some((each) => `${prefix}${key}`.startsWith(each));

  /** The code a visitor's browser runs before signing in; the account menu is behind it. */
  const sources = [
    join(APPS, panel, 'app/(auth)'),
    join(APPS, panel, 'src/auth'),
    join(APPS, panel, 'app/error.tsx'),
  ]
    .flatMap(filesUnder)
    .filter((file) => /\.tsx?$/u.test(file) && !/\.spec\.|user-menu/u.test(file))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');

  it('hold every text the pages before sign-in name', () => {
    const named = new Set<string>();
    for (const [, literal] of sources.matchAll(/['"`]([a-z][\w-]*(?:\.[\w-]+)+)\.?/giu)) {
      for (const start of [literal!, `identity.${literal!}`]) {
        keys
          .filter((key) => key === start || key.startsWith(`${start}.`))
          .forEach((key) => named.add(key));
      }
    }
    expect(named.size).toBeGreaterThan(50);
    expect([...named].filter((key) => !isPublic(key))).toEqual([]);
  });

  it('name only sections the panel has', () => {
    const unused = PANEL_SIGN_IN_PREFIXES[panel].filter(
      (each) => !keys.some((key) => key.startsWith(each)),
    );
    expect(unused).toEqual([]);
  });

  it('are a closed, small part of the panel', () => {
    // A new section here is a decision (ADR-0068 decision 3): its texts are read by anyone.
    const sections = new Set(
      keys.filter(isPublic).map((key) =>
        key
          .split('.')
          .slice(0, key.startsWith('identity.') ? 2 : 1)
          .join('.'),
      ),
    );
    expect([...sections].sort()).toEqual(SECTIONS[panel]);
    expect(keys.filter(isPublic).length).toBeLessThan(keys.length / 10);
    for (const key of [
      'orders.title',
      'identity.team.title',
      'identity.members.title',
      'nav.home',
    ]) {
      expect(isPublic(key)).toBe(false);
    }
  });
});
