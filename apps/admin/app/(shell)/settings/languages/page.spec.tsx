// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import LanguagesPage from './page.tsx';
import LanguagePage from './[language]/page.tsx';

const mocks = vi.hoisted(() => ({ get: vi.fn(), session: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
  notFound: () => {
    throw new Error('not-found');
  },
}));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../../src/server/settings-shell.tsx', () => ({
  SettingsShell: ({ children }: { readonly children: ReactNode }) => children,
}));
vi.mock('../../../../src/languages/languages-panel.tsx', () => ({ LanguagesPanel: () => null }));
vi.mock('../../../../src/languages/language-panel.tsx', () => ({ LanguagePanel: () => null }));
vi.mock('../../../../src/languages/panel-language-panel.tsx', () => ({
  PanelLanguagePanel: () => null,
}));

const VIEW = 'languages.language.view';
const MANAGE = 'languages.language.manage';
const PEOPLE = 'identity.admin-account.view';
const session = (permissionKeys: string[]) =>
  mocks.session.mockResolvedValue({
    kind: 'ok',
    session: { accountId: 'me', permissionKeys, csrfToken: 'c' },
  });
const language = (code: string, isDefault = false) => ({ code, isDefault, version: 1 });
const answers: Record<string, unknown> = {
  'languages/admin/languages': {
    defaultLanguage: 'en',
    languages: [language('en', true), language('fa')],
    addable: [],
  },
};
const asked = () => mocks.get.mock.calls.map(([path]) => String(path));
/** The element the page put in the shell. */
const inShell = (page: ReactNode) =>
  (page as ReactElement<{ children: ReactElement<Record<string, unknown>> }>).props.children.props;

beforeEach(() => {
  mocks.get.mockReset();
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve(
      path in answers ? { kind: 'ok', body: answers[path] } : { kind: 'unavailable' },
    ),
  );
});
afterEach(cleanup);

describe('the languages page', () => {
  it('reads the translators for a manager, and the accounts only when they may be seen', async () => {
    session([VIEW, MANAGE, PEOPLE]);
    const props = inShell(await LanguagesPage());
    expect(asked()).toEqual([
      'languages/admin/languages',
      'languages/admin/language-surfaces',
      'languages/admin/translator-scopes',
      'identity/admin/team?limit=100',
    ]);
    // Failed reads leave the page open: unknown states, and a card that says so.
    expect(props).toMatchObject({
      initialSurfaces: null,
      translators: { scopes: null, people: null, ownAccountId: 'me' },
      canManage: true,
    });
    mocks.get.mockClear();
    session([VIEW, MANAGE]);
    await LanguagesPage();
    expect(asked()).not.toContain('identity/admin/team?limit=100');
  });

  it('gives a viewer no translators card', async () => {
    session([VIEW]);
    expect(inShell(await LanguagesPage())).toMatchObject({ translators: null, canManage: false });
    expect(asked()).toEqual(['languages/admin/languages', 'languages/admin/language-surfaces']);
  });
});

describe('the page of one language', () => {
  const open = (code: string, surface?: string | string[]) =>
    LanguagePage({
      params: Promise.resolve({ language: code }),
      searchParams: Promise.resolve({ surface }),
    });

  it('opens a panel by its name, with its own checks and history', async () => {
    session([VIEW]);
    expect(inShell(await open('fa', 'admin-panel'))).toMatchObject({
      surface: 'admin-panel',
      initialGate: null,
      history: null,
    });
    expect(asked().slice(1)).toEqual([
      'languages/admin/languages/fa/history?surface=admin-panel',
      'languages/admin/languages/fa/panels/admin-panel/gate',
    ]);
  });

  it.each([undefined, 'site', 'shop', ['admin-panel', 'seller-panel']])(
    'opens the site for surface=%s',
    async (surface) => {
      session([VIEW]);
      expect(inShell(await open('fa', surface))).not.toHaveProperty('surface');
      expect(asked().slice(1)).toEqual([
        'languages/admin/languages/fa/history?surface=site',
        'languages/admin/languages/fa/gate',
        'languages/admin/languages/fa/fixed-texts',
      ]);
    },
  );

  it('has no panel page for English', async () => {
    session([VIEW]);
    expect(inShell(await open('en', 'seller-panel'))).not.toHaveProperty('surface');
    expect(asked()).toEqual(['languages/admin/languages']);
  });
});
