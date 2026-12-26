// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { BEEN_HERE_KEY } from '../src/account/been-here.ts';
import { CAMPAIGN_COOKIE } from '../src/campaign-link/campaign-link.ts';
import { CONSENT_COOKIE, ONE_TAP_STATE_COOKIE } from '../src/consent/consent.ts';
import { DELIVER_TO_COOKIE } from '../src/delivery/deliver-to.ts';
import { LANGUAGE_COOKIE } from '../src/i18n/language-choice.ts';
import {
  INVITE_FRIEND_COOKIE,
  INVITE_STORE_COOKIE,
  INVITE_TOKEN_COOKIE,
} from '../src/invite/invite-cookie.ts';
import { GROUP_KEY } from '../src/popup/comparison-group.ts';
import { PALETTE_COOKIE, TEXT_SIZE_COOKIE } from '../src/preferences/preferences.ts';
import type * as infoPageSource from '../src/storefront/info-page-source.ts';
import type { InfoRead } from '../src/storefront/info-page-source.ts';
import { sessionCookieNames } from '../src/storefront/session-relay.ts';

// The Cookie policy (/cookie-policy, a legal page an admin publishes) and the cookie settings
// (/cookies, where the choice is made) lead to each other, and the AU starting text names every
// cookie the site keeps in a buyer's browser.

vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale: 'en', messages, namespace: namespace as 'store' })),
  getLocale: () => Promise.resolve('en'),
}));
vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ get: () => undefined }),
  headers: () => Promise.resolve(new Headers()),
}));
vi.mock('../src/campaign-link/link-counting.ts', () => ({
  loadLinkCounting: () => Promise.resolve(false),
}));
vi.mock('../src/one-tap/one-tap-source.ts', () => ({
  loadOneTapAvailable: () => Promise.resolve(false),
}));
vi.mock('../src/consent/save-consent.ts', () => ({ saveConsent: () => Promise.resolve() }));

const read = vi.fn<(key: string) => Promise<InfoRead>>();
vi.mock('../src/storefront/info-page-source.ts', async (original) => ({
  ...(await original<typeof infoPageSource>()),
  loadInfoPage: (key: string) => read(key),
}));

const { default: CookiePolicyPage } = await import('../app/(shop)/cookie-policy/page.tsx');
const { default: CookiesPage } = await import('../app/(shop)/cookies/page.tsx');

const PUBLISHED: InfoRead = {
  kind: 'page',
  page: {
    versionNo: 2,
    publishedAt: '2026-12-26T01:00:00Z',
    sections: [
      {
        kind: 'text',
        id: 'm1',
        blocks: [{ type: 'paragraph', spans: [{ text: 'Words of the policy.' }] }],
      },
    ],
    faq: null,
  },
};

type AsyncElement = ReactElement<Record<string, unknown>, (props: object) => Promise<ReactNode>>;
const isAsync = (node: ReactNode): node is AsyncElement =>
  isValidElement(node) &&
  typeof node.type === 'function' &&
  node.type.constructor.name === 'AsyncFunction';

/** jsdom renders no async server component, so each one is resolved first, also inside another. */
async function resolved(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all((node as ReactNode[]).map(resolved));
  if (isAsync(node)) return resolved(await node.type(node.props));
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  const { children } = node.props;
  if (children === undefined) return node;
  const inner = await resolved(children);
  return { ...node, props: { ...node.props, children: inner } } as ReactNode;
}

const show = async (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {await resolved(node)}
    </NextIntlClientProvider>,
  );

beforeEach(() => read.mockReset());
afterEach(cleanup);

describe('the cookie policy route', () => {
  it('shows the published legal text with its version and the way to the choice', async () => {
    read.mockResolvedValue(PUBLISHED);
    await show(CookiePolicyPage());
    expect(read).toHaveBeenCalledWith('cookies');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Cookie policy');
    expect(screen.getByText('Words of the policy.')).toBeTruthy();
    expect(screen.getByText('Version 2 · Last updated Dec 26, 2026')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Cookie settings' }).getAttribute('href')).toBe(
      '/cookies',
    );
  });
});

describe('the cookie settings page', () => {
  it('stays the consent page and links the policy once it is published', async () => {
    read.mockResolvedValue(PUBLISHED);
    await show(await CookiesPage());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Cookie settings');
    expect(screen.getByRole('switch', { name: /Personalization/u })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Cookie policy' }).getAttribute('href')).toBe(
      '/cookie-policy',
    );
  });

  it.each(['none', 'failed'] as const)('names no policy when the read says %s', async (kind) => {
    read.mockResolvedValue({ kind });
    const { container } = await show(await CookiesPage());
    expect(within(container).queryByRole('link', { name: 'Cookie policy' })).toBeNull();
  });
});

describe('the AU starting text of the cookie policy', () => {
  const seeds = JSON.parse(
    readFileSync(join(process.cwd(), '../../config/storefront-page-seeds/AU.json'), 'utf8'),
  ) as { pages: { cookies: unknown } };
  const words = JSON.stringify(seeds.pages.cookies);

  it.each([
    ...Object.values(sessionCookieNames('AU')),
    CONSENT_COOKIE,
    CAMPAIGN_COOKIE,
    DELIVER_TO_COOKIE,
    PALETTE_COOKIE,
    TEXT_SIZE_COOKIE,
    LANGUAGE_COOKIE,
    INVITE_TOKEN_COOKIE,
    INVITE_STORE_COOKIE,
    INVITE_FRIEND_COOKIE,
    '_ga',
    ONE_TAP_STATE_COOKIE,
    // Kept in the browser's own storage.
    GROUP_KEY,
    BEEN_HERE_KEY,
  ])('names %s', (name) => {
    expect(words).toMatch(new RegExp(`(?<![\\w-])${name}(?![\\w-])`, 'u'));
  });
});
