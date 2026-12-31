// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { COUNTRY_OPTIONS } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { renderToString } from 'react-dom/server';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  return {
    getTranslations: () =>
      Promise.resolve(
        createTranslator({ locale: 'en-AU', messages, namespace: 'route.not-found' }),
      ),
  };
});

import NotFoundPage from '../../app/not-found.tsx';
import { permissionGroup, permissionLabel } from '../roles/role-name.ts';
import { useSellerActionWords } from '../sellers/activity/activity-words.ts';
import { useChangeWords } from '../settings/last-changed.tsx';
import {
  useAllergenWords,
  useCertificateTypeWords,
  useCountries,
  useCourierStatus,
  useFieldWords,
  useValueWords,
  wordKey,
} from './code-words.ts';

// The words of what the API names by a code. The lists come from the API's own code, so a new
// permission, action, field or courier status without a word fails here, not in a translated panel.

afterEach(cleanup);

const words = messages['code-words'];
const API = path.resolve(import.meta.dirname, '../../../api');
const readApi = (file: string) => readFileSync(path.join(API, file), 'utf8');

const provide =
  (locale: string, own: object = messages) =>
  ({ children }: { readonly children: ReactNode }) => (
    <NextIntlClientProvider locale={locale} messages={own as typeof messages}>
      {children}
    </NextIntlClientProvider>
  );
const hook = <T,>(use: () => T, locale = 'en-AU', own?: object): T =>
  renderHook(use, { wrapper: provide(locale, own) }).result.current;

const at = (tree: unknown, keys: string): unknown =>
  keys
    .split('.')
    .reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree);

describe('every code of the API has a word', () => {
  it('names the actions and the fields of a seller’s Activity', () => {
    const source = readApi('src/modules/sellers/domain/seller-activity.ts');
    const between = (from: string, to: string) =>
      [...source.slice(source.indexOf(from), source.indexOf(to)).matchAll(/'([\w.-]+)'/g)].map(
        (match) => match[1]!,
      );
    const types = between('SELLER_ACTIVITY_AREAS', 'as const satisfies');
    const namedIn = between(
      'SELLER_ACTIVITY_NAMED_IN = {',
      '/** Every target type of the tab that',
    );
    expect(namedIn.length).toBeGreaterThan(20);
    const namesSeller = (side: object | null) =>
      side !== null &&
      ['sellerId', 'ownerSellerId', 'referringSellerId'].some((name) => name in side);
    const ignored = between('SELLER_ACTIVITY_IGNORED_KEYS', '/** The views');
    const rows = (
      JSON.parse(readApi('test/contracts/audit-action-catalogue.snapshot.json')) as readonly {
        readonly action: string;
        readonly targetType: string;
        readonly before: object | null;
        readonly after: object | null;
      }[]
    ).filter(
      (row) =>
        types.includes(row.targetType) ||
        (namedIn.includes(row.targetType) && (namesSeller(row.before) || namesSeller(row.after))),
    );
    expect(rows.length).toBeGreaterThan(100);
    const actionOf = hook(useSellerActionWords);
    expect(
      rows.map((row) => row.action).filter((a) => actionOf(a) !== at(words.action, a)),
    ).toEqual([]);
    const fields = new Set(
      rows.flatMap((row) => [...Object.keys(row.before ?? {}), ...Object.keys(row.after ?? {})]),
    );
    expect(
      [...fields].filter(
        (field) =>
          !ignored.includes(field) &&
          !at(words['audit-field'], wordKey(field)) &&
          !at(words.field, wordKey(field)),
      ),
    ).toEqual([]);
  });

  it('names every platform permission and its group', () => {
    const files = readdirSync(path.join(API, 'src'), { recursive: true, encoding: 'utf8' }).filter(
      (file) => file.endsWith('.ts') && !file.includes('.spec.') && file.includes('permission'),
    );
    const keys = files.flatMap((file) =>
      [
        ...readApi(path.join('src', file)).matchAll(
          /definePermission\(\s*'[^']+',\s*\{\s*key: '([^']+)',\s*scope: 'platform'/g,
        ),
      ].map((match) => match[1]!),
    );
    expect(keys.length).toBeGreaterThan(300);
    const missing = keys.filter((key) => {
      const [module, resource, ...action] = key.split('.');
      return (
        !at(words['permission-group'], `${module}.${resource}`) ||
        !at(words['permission-action'], action.join('-'))
      );
    });
    expect(missing).toEqual([]);
  });

  it('names every kind of a system request', () => {
    const source = readApi('test/contracts/system-change-registrars.contract.spec.ts');
    const kinds = [
      ...source.matchAll(
        /\[\s*'([a-z-]+\.[a-z-]+)',\s*'[a-z-]+',\s*'[a-z-]+',\s*'(?:review|approval)'/g,
      ),
    ].map((match) => match[1]!.replace('.', '--'));
    expect(kinds.length).toBeGreaterThan(30);
    expect(kinds.filter((kind) => !(kind in messages['system-requests'].kind))).toEqual([]);
  });

  it('names every status of the couriers', () => {
    const codes = ['auspost', 'doordash-drive', 'uber-direct', 'zoom2u'].flatMap((carrier) => {
      const source = readApi(`src/modules/shipping/infrastructure/${carrier}-carrier.ts`);
      const table = /STATUS_CODES[^{]*\{([^}]*)\}/.exec(source)?.[1] ?? '';
      return [...table.matchAll(/: '([A-Z_]+)'/g)].map((match) => match[1]!);
    });
    const drive = readApi('src/modules/shipping/domain/drive-webhook-event.ts');
    codes.push(...[...drive.matchAll(/case '([A-Z_]+)'/g)].map((match) => match[1]!));
    const test = readApi('src/modules/shipping/domain/fake-test-webhook-event.ts');
    codes.push(...[...test.matchAll(/^ {2}'([A-Z_]+)',$/gm)].map((match) => match[1]!));
    expect(codes).toEqual(expect.arrayContaining(['AT_DROPOFF', 'LOST']));
    expect(codes.filter((code) => !(wordKey(code) in words['courier-status']))).toEqual([]);
  });

  it('names every allergen, and every country as the kit does', () => {
    const source = readFileSync(
      path.join(API, '../../packages/shared-kernel/src/food-facts.ts'),
      'utf8',
    );
    const list = /ALLERGEN_CODES = \[([^\]]*)\]/.exec(source)?.[1] ?? '';
    const codes = [...list.matchAll(/'([a-z-]+)'/g)].map((match) => match[1]!);
    expect(codes.length).toBeGreaterThan(20);
    expect([...codes, 'tree-nuts'].filter((code) => !(code in words.allergen))).toEqual([]);
    expect(messages.countries).toEqual(
      Object.fromEntries(COUNTRY_OPTIONS.map(({ value, label }) => [value, label])),
    );
  });
});

describe('a code without a word', () => {
  it('is spelled out, and a courier’s is shown as it was sent', () => {
    expect(hook(useFieldWords)('someNewField')).toBe('Some new field');
    expect(hook(useAllergenWords)('sun-flower')).toBe('Sun flower');
    expect(hook(useCertificateTypeWords)('gmo-free')).toBe('Gmo free');
    for (const typed of ['Something typed', 'PICKUP', 'Live']) {
      expect(hook(useValueWords)(typed)).toBeUndefined();
    }
    expect(hook(useCourierStatus)('LOST_AT_SEA')).toBe('LOST_AT_SEA');
    expect(hook(useCourierStatus)('constructor')).toBe('constructor');
    expect(hook(useCountries).nameOf('XX')).toBe('XX');
  });
});

describe('in a translated panel', () => {
  const persian = {
    ...messages,
    countries: { ...messages.countries, AU: 'استرالیا', AF: 'افغانستان', DE: 'آلمان' },
    'code-words': {
      ...words,
      value: { ...words.value, 'customers-only': 'فقط مشتریان', paused: 'متوقف' },
      'permission-action': { ...words['permission-action'], edit: 'ویرایش' },
    },
  };

  it('gives the countries in the order of their names there', () => {
    const { options, nameOf } = hook(useCountries, 'fa', persian);
    expect(nameOf('au')).toBe('استرالیا');
    expect(options).toHaveLength(249);
    const own = options.map((option) => option.value).filter((v) => ['AU', 'AF', 'DE'].includes(v));
    expect(own).toEqual(['DE', 'AU', 'AF']);
    // The search still finds the English name.
    expect(options.find(({ value }) => value === 'DE')?.keywords).toBe('Germany');
    expect(hook(useCountries).options).toBe(COUNTRY_OPTIONS);
    // The server's page keeps the source's order.
    const First = () => <>{useCountries().options[0]!.label}</>;
    const Page = provide('fa', persian);
    expect(
      renderToString(
        <Page>
          <First />
        </Page>,
      ),
    ).toBe('افغانستان');
  });

  it('words the values of a settings history, but not those of a page of typed texts', () => {
    const history = hook(() => useChangeWords(), 'fa', persian);
    expect(history.value?.('users', 'customers-only')).toBe('فقط مشتریان');
    expect(history.value?.('email', 'help@example.com')).toBeUndefined();
    expect(history.value?.('retentionDays', 30)).toBeUndefined();
    expect(
      hook(() => useChangeWords({ humanizeCodes: false }), 'fa', persian).value,
    ).toBeUndefined();
  });

  it('words a permission', () => {
    const texts = Object.assign((key: string) => String(at(persian, key)), {
      has: (key: string) => at(persian, key) !== undefined,
    });
    expect(permissionLabel(texts, 'catalog.brand.edit')).toBe('ویرایش');
    expect(permissionGroup(texts, 'storefront.seo')).toBe('SEO');
    expect(permissionLabel(texts, 'catalog.brand.brand-new')).toBe('Brand new');
  });
});

it('says in the panel’s words that an address outside its pages does not exist', async () => {
  render(await NotFoundPage(), { wrapper: provide('en-AU') });
  expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toBeTruthy();
});
