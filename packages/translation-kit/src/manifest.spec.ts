import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fingerprintOf } from './fingerprint';
import {
  areaOf,
  buildManifest,
  flattenMessages,
  flattenPanelMessages,
  isBuyerIdentityMailKey,
  PANEL_KEY_PREFIX,
  PANELS,
  panelMessages,
  panelOfKey,
} from './manifest';

describe('fingerprintOf', () => {
  it('is the first 12 hex digits of the SHA-256 of the UTF-8 text', () => {
    expect(fingerprintOf('mondapac')).toBe('5691a2fd954d');
    expect(fingerprintOf('')).toHaveLength(12);
  });
});

describe('flattenMessages', () => {
  it('joins nested names with dots', () => {
    expect([...flattenMessages({ a: { b: 'x', c: { d: 'y' } }, e: 'z' })]).toEqual([
      ['a.b', 'x'],
      ['a.c.d', 'y'],
      ['e', 'z'],
    ]);
  });
  it('refuses a leaf that is not a text', () => {
    expect(() => flattenMessages({ a: 1 })).toThrow('a is not a text');
    expect(() => flattenMessages({ a: ['x'] })).toThrow();
  });
});

describe('isBuyerIdentityMailKey', () => {
  it.each([
    ['identity.mail.confirm-email.customer.subject', true],
    ['identity.mail.common.footer', true],
    ['identity.mail.common.account-line.customer', true],
    ['identity.mail.common.account-line.seller', false],
    ['identity.mail.common.account-line.admin', false],
    ['identity.mail.common.account-line.agent', false],
    ['identity.mail.invitation.agent.body', false],
    ['identity.mail.confirm-email.seller.body', false],
    ['store.name', false],
  ])('%s -> %s', (key, expected) => {
    expect(isBuyerIdentityMailKey(key)).toBe(expected);
  });
});

describe('buildManifest', () => {
  const sources = {
    site: { store: { name: 'mondapac' }, a: 'Hi' },
    identityMail: {
      'identity.mail.x.customer.subject': 'S',
      'identity.mail.x.seller.subject': 'T',
    },
    notifications: new Map([['notifications.order-ready.body', 'B']]),
    panels: { admin: { store: { name: 'Store' } }, seller: { store: { steps: ['One', 'Two'] } } },
    release: 100,
  };

  it('lists site, buyer identity mail, notification and panel keys, sorted, with fingerprints', () => {
    const manifest = buildManifest(sources);
    expect(manifest.keys.map((k) => [k.key, k.kind])).toEqual([
      ['a', 'site'],
      ['admin-panel.store.name', 'admin'],
      ['identity.mail.x.customer.subject', 'email'],
      ['notifications.order-ready.body', 'email'],
      ['seller-panel.store.steps.0', 'seller'],
      ['seller-panel.store.steps.1', 'seller'],
      ['store.name', 'site'],
    ]);
    expect(manifest.keys[6]?.fingerprint).toBe('5691a2fd954d');
    expect(manifest.release).toBe(100);
  });

  it('has a hash that follows the content, not the release', () => {
    const a = buildManifest(sources);
    expect(buildManifest({ ...sources, release: 200 }).hash).toBe(a.hash);
    expect(buildManifest({ ...sources, site: { a: 'Hello' } }).hash).not.toBe(a.hash);
  });

  it('refuses a key that is not allowed or appears twice', () => {
    expect(() => buildManifest({ ...sources, site: { 'bad key': 'x' } })).toThrow('not allowed');
    expect(() =>
      buildManifest({ ...sources, site: { 'identity.mail.x.customer.subject': 'x' } }),
    ).toThrow('twice');
  });

  it('refuses a site or mail key that starts like a key of a panel', () => {
    for (const panel of PANELS) {
      const key = `${PANEL_KEY_PREFIX[panel]}x`;
      expect(() => buildManifest({ ...sources, site: { [key]: 'x' } })).toThrow(
        'starts like a key of a panel',
      );
      expect(() => buildManifest({ ...sources, notifications: new Map([[key, 'x']]) })).toThrow(
        'starts like a key of a panel',
      );
    }
  });

  it('refuses a key that starts like a key of a legal page', () => {
    expect(() => buildManifest({ ...sources, site: { legal: { terms: 'x' } } })).toThrow(
      'starts like a key of a legal page',
    );
    const panels = { ...sources.panels, admin: { legal: { title: 'x' } } };
    expect(() => buildManifest({ ...sources, panels })).not.toThrow();
  });

  it('still refuses a list in the site messages', () => {
    expect(() => buildManifest({ ...sources, site: { steps: ['x'] } })).toThrow('not a text');
  });
});

describe('the texts of a panel', () => {
  const english = {
    title: 'Title',
    empty: [],
    group: {},
    days: { '0': 'Sunday', '1': 'Monday' },
    steps: ['One', 'Two'],
    help: [
      { title: 'A', good: ['a1', 'a2'] },
      { title: 'B', good: [] },
    ],
  };
  const all = (mark: string): Map<string, string> =>
    new Map(
      [...flattenPanelMessages(english)].map(([key, text]) => [`seller-panel.${key}`, mark + text]),
    );

  it('names the items of a list by their place', () => {
    expect([...flattenPanelMessages(english).keys()]).toEqual([
      'title',
      'days.0',
      'days.1',
      'steps.0',
      'steps.1',
      'help.0.title',
      'help.0.good.0',
      'help.0.good.1',
      'help.1.title',
    ]);
  });

  it('refuses a leaf that is no text, and a name with a dot', () => {
    expect(() => flattenPanelMessages({ a: [1] })).toThrow('a.0 is not a text');
    expect(() => flattenPanelMessages({ a: null })).toThrow('a is not a text');
    expect(() => flattenPanelMessages({ 'a.b': 'x' })).toThrow('has a dot');
  });

  it('puts the translations into the shape of the English', () => {
    expect(panelMessages('seller', english, all('x'))).toEqual({
      title: 'xTitle',
      empty: [],
      group: {},
      days: { '0': 'xSunday', '1': 'xMonday' },
      steps: ['xOne', 'xTwo'],
      help: [
        { title: 'xA', good: ['xa1', 'xa2'] },
        { title: 'xB', good: [] },
      ],
    });
  });

  it('keeps a text without a translation English, and only that text', () => {
    const texts = all('x');
    texts.delete('seller-panel.title');
    texts.delete('seller-panel.days.1');
    expect(panelMessages('seller', english, texts)).toMatchObject({
      title: 'Title',
      days: { '0': 'xSunday', '1': 'Monday' },
      steps: ['xOne', 'xTwo'],
    });
  });

  it.each(['help.0.good.1', 'help.1.title'])(
    'keeps the whole list English when %s has no translation',
    (missing) => {
      const texts = all('x');
      texts.delete(`seller-panel.${missing}`);
      const out = panelMessages('seller', english, texts) as typeof english;
      expect(out.help).toEqual(english.help);
      expect(out.steps).toEqual(['xOne', 'xTwo']);
    },
  );

  it('keeps a list English when the translations hold an item the English does not', () => {
    const texts = all('x').set('seller-panel.steps.2', 'xThree');
    const out = panelMessages('seller', english, texts) as typeof english;
    expect(out.steps).toEqual(english.steps);
    expect(out.help[0]?.title).toBe('xA');
  });

  it('never takes a text of the other panel or of the site', () => {
    const texts = new Map([
      ['title', 'site'],
      ['admin-panel.title', 'admin'],
      ['admin-panel.steps.0', 'admin'],
      ['admin-panel.steps.1', 'admin'],
    ]);
    expect(panelMessages('seller', english, texts)).toEqual(english);
  });

  describe.each(PANELS)('of the real %s file', (panel) => {
    const file = path.resolve(__dirname, `../../../apps/${panel}/messages/en.json`);
    const real = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    const texts = new Map(
      [...flattenPanelMessages(real)].map(([key, text]) => [PANEL_KEY_PREFIX[panel] + key, text]),
    );

    it('comes back unchanged from its flat form, the order of the names too', () => {
      expect(JSON.stringify(panelMessages(panel, real, texts))).toBe(JSON.stringify(real));
    });

    it('takes every text from the translations, and stays English without them', () => {
      const marked = new Map([...texts].map(([key, text]) => [key, `~${text}`]));
      const back = flattenPanelMessages(panelMessages(panel, real, marked));
      expect(back.size).toBe(texts.size);
      expect([...back.values()].every((text) => text.startsWith('~'))).toBe(true);
      expect(panelMessages(panel, real, new Map())).toEqual(real);
    });

    it('has a key and an area the store accepts for every text', () => {
      const site = JSON.parse(
        readFileSync(path.resolve(__dirname, '../../../apps/web/messages/en.json'), 'utf8'),
      ) as unknown;
      const manifest = buildManifest({
        site,
        identityMail: {},
        notifications: new Map(),
        panels: { admin: {}, seller: {}, [panel]: real },
        release: 1,
      });
      const keys = manifest.keys.filter((entry) => entry.kind === panel);
      expect(keys).toHaveLength(texts.size);
      for (const { key } of keys) {
        expect(panelOfKey(key)).toBe(panel);
        expect(areaOf(key)).toMatch(/^[A-Za-z][A-Za-z0-9-]{0,63}$/u);
      }
    });
  });
});

describe('areaOf', () => {
  it('groups mail keys and takes the first segment of a site key', () => {
    expect(areaOf('account.title')).toBe('account');
    expect(areaOf('identity.mail.common.footer')).toBe('emails');
    expect(areaOf('notifications.order-ready.body')).toBe('emails');
    expect(areaOf('plain')).toBe('plain');
  });
  it('takes the segment after the prefix of a panel key, and tells the site area seller apart', () => {
    expect(areaOf('admin-panel.sellers.list.title')).toBe('sellers');
    expect(areaOf('seller-panel.catalog.title')).toBe('catalog');
    expect(areaOf('seller-panel.notifications.x')).toBe('notifications');
    expect(areaOf('seller.badge')).toBe('seller');
    expect(panelOfKey('seller.badge')).toBeNull();
  });
});
