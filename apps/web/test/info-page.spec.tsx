// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { InfoFailed, InfoPage } from '../src/info/info-page.tsx';
import {
  infoPageOf,
  keepInfoAnswer,
  loadInfoPage,
  type InfoPageContent,
} from '../src/storefront/info-page-source.ts';

let locale = 'en';
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale, messages, namespace: namespace as 'store' })),
  getLocale: () => Promise.resolve(locale),
}));

afterEach(() => {
  locale = 'en';
  cleanup();
});

const published = (slots: unknown[], over: object = {}) => ({
  kind: 'page',
  page: {
    kind: 'system',
    key: 'terms',
    slug: null,
    templateKey: 'system.info',
    title: null,
    seo: {},
    linked: null,
    versionNo: 3,
    publishedAt: '2026-12-07T01:00:00Z',
    slots,
    ...over,
  },
});

const body = (modules: unknown[]) => ({ key: 'body', kind: 'modules', width: 'column', modules });
const faqSlot = (modules: unknown[]) => ({ key: 'faq', kind: 'modules', width: 'column', modules });

const text = {
  id: 'm1',
  module: 'text-block',
  config: {
    blocks: [
      { type: 'heading', level: 2, text: '1. Who we are' },
      {
        type: 'paragraph',
        spans: [
          // Parts arrive trimmed, as the API keeps them.
          { text: 'Read our' },
          { text: 'privacy policy', href: '/privacy' },
          { text: 'or' },
          { text: 'the OAIC', href: 'https://oaic.gov.au' },
          { text: 'bad', href: 'javascript:alert(1)' },
          { text: 'worse', href: '//evil.example' },
          { text: '.' },
        ],
      },
      { type: 'list', items: [[{ text: 'Food' }], [{ text: 'Drinks' }]] },
      { type: 'script', text: '<b>no</b>' },
    ],
  },
};
const faq = {
  id: 'm2',
  module: 'faq',
  config: {
    items: [{ question: 'Can I return food?', answer: [{ text: 'If it is faulty, yes.' }] }],
  },
};

describe('reading an information page', () => {
  it('keeps text, safe links, lists and questions, and drops what it does not know', () => {
    const page = infoPageOf(
      published([
        body([text, { id: 'm3', module: 'product-shelf', config: { source: {} } }]),
        faqSlot([faq]),
      ]),
    );
    expect(page).not.toBeNull();
    expect(page!.versionNo).toBe(3);
    expect(page!.sections).toHaveLength(1);
    const section = page!.sections[0]!;
    expect(section.kind).toBe('text');
    if (section.kind !== 'text') return;
    expect(section.blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list']);
    const paragraph = section.blocks[1]!;
    if (paragraph.type !== 'paragraph') return;
    expect(paragraph.spans).toEqual([
      { text: 'Read our' },
      { text: 'privacy policy', href: '/privacy' },
      { text: 'or' },
      { text: 'the OAIC', href: 'https://oaic.gov.au' },
      { text: 'bad' },
      { text: 'worse' },
      { text: '.' },
    ]);
    expect(page!.faq?.items).toHaveLength(1);
  });

  it('is nothing until a version is published, or when nothing in it is usable', () => {
    expect(infoPageOf(published([body([text])], { versionNo: null }))).toBeNull();
    expect(infoPageOf(published([body([])]))).toBeNull();
    expect(infoPageOf({ kind: 'redirect', to: '/' })).toBeNull();
    expect(infoPageOf('nope')).toBeNull();
  });

  it('shows a ready-made picture only, with its alt text', () => {
    const page = infoPageOf(
      published([
        body([
          {
            id: 'a',
            module: 'image-text',
            config: {
              heading: 'Local sellers',
              body: [{ text: 'Shops near you.' }],
              image: { ref: 'https://evil.example/x.jpg', alt: 'x' },
              imageSide: 'end',
            },
          },
        ]),
      ]),
    );
    const section = page!.sections[0]!;
    expect(section.kind === 'image-text' && section.image).toBeFalsy();
  });

  it('caps sections, questions and spans, and drops a link with a tab in it', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ ...text, id: `t${i}` }));
    const questions = Array.from({ length: 25 }, (_, i) => ({
      question: `Question ${i}?`,
      answer: [{ text: 'Answer.' }],
    }));
    const page = infoPageOf(
      published([body(many), faqSlot([{ id: 'f', module: 'faq', config: { items: questions } }])]),
    );
    expect(page!.sections).toHaveLength(10);
    expect(page!.faq!.items).toHaveLength(20);
    const spans = Array.from({ length: 30 }, (_, i) => ({ text: `s${i}`, href: '/\t/evil.test' }));
    const capped = infoPageOf(
      published([
        body([
          {
            id: 'p',
            module: 'text-block',
            config: { blocks: [{ type: 'paragraph', spans }] },
          },
        ]),
      ]),
    );
    const section = capped!.sections[0]!;
    if (section.kind !== 'text') throw new Error('text section expected');
    const paragraph = section.blocks[0]!;
    if (paragraph.type !== 'paragraph') throw new Error('paragraph expected');
    expect(paragraph.spans).toHaveLength(20);
    expect(paragraph.spans.every((span) => span.href === undefined)).toBe(true);
  });

  it('tells "never published" from a read that failed', async () => {
    const answer = (value: unknown) => () => Promise.resolve(value as never);
    expect(await loadInfoPage('terms', 'en', answer({ kind: 'off' }))).toEqual({ kind: 'none' });
    expect(
      await loadInfoPage(
        'terms',
        'en',
        answer({ kind: 'failed', status: 404, code: 'storefront.page-not-found' }),
      ),
    ).toEqual({ kind: 'none' });
    expect(await loadInfoPage('terms', 'en', answer({ kind: 'failed', status: 503 }))).toEqual({
      kind: 'failed',
    });
    expect(
      await loadInfoPage('terms', 'en', answer({ kind: 'ok', body: published([body([text])]) })),
    ).toMatchObject({ kind: 'page', page: { versionNo: 3 } });
    expect(
      await loadInfoPage(
        'terms',
        'en',
        answer({ kind: 'ok', body: published([body([text])], { versionNo: null }) }),
      ),
    ).toEqual({ kind: 'none' });
  });

  it('reads the page under its own key, through the short shared cache', async () => {
    const paths: string[] = [];
    const record = (path: string, options?: { share?: unknown }) => {
      paths.push(path);
      expect(options?.share).toBe(keepInfoAnswer);
      return Promise.resolve({ kind: 'off' as const });
    };
    await loadInfoPage('seller-terms', 'en', record);
    // Another language asks for the page's translations; a malformed one is never sent.
    await loadInfoPage('seller-terms', 'fa', record);
    await loadInfoPage('seller-terms', 'fa"x', record);
    expect(paths).toEqual([
      'storefront/pages/seller-terms',
      'storefront/pages/seller-terms?language=fa',
      'storefront/pages/seller-terms',
    ]);
    expect(keepInfoAnswer({ kind: 'failed', status: 503 })).toBe(false);
    expect(keepInfoAnswer({ kind: 'failed', status: 404 })).toBe(false);
  });
});

describe('the information page', () => {
  const content = infoPageOf(published([body([text]), faqSlot([faq])])) as InfoPageContent;

  it('shows the name, version and date of a legal page, its text and questions without script', async () => {
    render(await InfoPage({ name: 'Terms of use', content, legal: true, showHelp: true }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Terms of use');
    expect(screen.getByText('Version 3 · Last updated Dec 7, 2026')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: '1. Who we are' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
    // A space between parts, none before closing punctuation.
    expect(screen.getByRole('link', { name: 'privacy policy' }).parentElement?.textContent).toBe(
      'Read our privacy policy or the OAIC bad worse.',
    );
    const outside = screen.getByRole('link', { name: 'the OAIC' });
    expect(outside.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'bad' })).toBeNull();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Food', 'Drinks']);
    // Questions are native details elements: they open and close with no JavaScript.
    const question = screen.getByText('Can I return food?').closest('details');
    expect(question).not.toBeNull();
    const help = screen.getByRole('region', { name: 'Still need help?' });
    expect(within(help).getByRole('link', { name: 'Contact support' }).getAttribute('href')).toBe(
      '/help/contact',
    );
  });

  const inLanguage = async (language: string, legal: boolean) => {
    locale = language;
    return render(
      <NextIntlClientProvider locale={language} messages={messages} timeZone="UTC">
        {await InfoPage({
          name: 'Page name',
          content,
          legal,
          showHelp: true,
          bottom: <p>Built-in part</p>,
        })}
      </NextIntlClientProvider>,
    );
  };
  const LINE = messages['info-page']['english-only'];

  it.each(['fa-u-ca-gregory-nu-latn', 'ru'])(
    'marks the text of a legal page as English under one line, for a buyer who reads %s',
    async (language) => {
      const { container } = await inLanguage(language, true);
      const line = screen.getByText(LINE);
      const english = container.querySelector('[lang="en"]')!;
      expect(english.getAttribute('dir')).toBe('ltr');
      expect(line.compareDocumentPosition(english)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(within(english as HTMLElement).getByText('1. Who we are')).toBeTruthy();
      expect(within(english as HTMLElement).getByText('If it is faulty, yes.')).toBeTruthy();
      // Everything that is not the admin's text stays in the buyer's language.
      for (const own of ['Page name', LINE, 'Built-in part', 'Still need help?', /^Version 3/u]) {
        expect(screen.getByText(own).closest('[lang]')).toBeNull();
      }
      expect(
        screen.getByText('Questions and answers').closest('[lang]')?.getAttribute('lang'),
      ).toBe(language.slice(0, 2));
    },
  );

  it('adds nothing in English, or to a page that is translated', async () => {
    const { container } = await inLanguage('en', true);
    expect([screen.queryByText(LINE), container.querySelector('[lang]')]).toEqual([null, null]);
    cleanup();
    const help = await inLanguage('fa', false);
    expect([screen.queryByText(LINE), help.container.querySelector('[lang]')]).toEqual([
      null,
      null,
    ]);
  });

  it('shows only the date on a help page, and no help box where it is not wanted', async () => {
    render(await InfoPage({ name: 'Help and FAQs', content, legal: false, showHelp: false }));
    expect(screen.getByText('Last updated Dec 7, 2026')).toBeTruthy();
    expect(screen.queryByText(/Version/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Still need help?' })).toBeNull();
  });

  it('puts built-in parts under the name and after the questions', async () => {
    render(
      await InfoPage({
        name: 'Contact support',
        content,
        legal: false,
        showHelp: false,
        top: <p>Help with order box</p>,
        bottom: <p>Contact form</p>,
      }),
    );
    const text = document.body.textContent ?? '';
    expect(text.indexOf('Help with order box')).toBeGreaterThan(text.indexOf('Contact support'));
    expect(text.indexOf('Contact form')).toBeGreaterThan(text.indexOf('Help with order box'));
  });

  it('says when the page did not load, with Try again', async () => {
    render(await InfoFailed({ name: 'Privacy policy', path: '/privacy' }));
    expect(screen.getByRole('alert').textContent).toContain("This page didn't load.");
    expect(screen.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe('/privacy');
  });
});
