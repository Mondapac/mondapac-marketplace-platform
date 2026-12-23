// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { NewPostButton, NewPostForm } from './new-post-form.tsx';
import type { Taxonomy } from './types.ts';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const POST = id(1);
const taxonomy: Taxonomy = {
  categories: [
    { id: id(5), slug: 'recipes', position: 1, names: { en: 'Recipes' } },
    { id: id(7), slug: 'ramadan', position: 1, parentId: id(5), names: { en: 'Ramadan' } },
    { id: id(6), slug: 'news', position: 2, names: { en: 'News' } },
  ],
  tags: [],
};

function serve(options: { taxonomyFails?: boolean; create?: unknown } = {}) {
  call.mockImplementation((...args: unknown[]) => {
    const [method, path] = args;
    if (method === 'GET' && path === 'blog/admin/taxonomy') {
      return Promise.resolve(
        (options.taxonomyFails === true
          ? { ok: false, failure: { status: 503, code: 'unavailable' } }
          : { ok: true, status: 200, body: taxonomy }) as never,
      );
    }
    if (method === 'POST' && path === 'blog/admin/posts') {
      return Promise.resolve(
        (options.create ?? { ok: true, status: 201, body: { id: POST } }) as never,
      );
    }
    return Promise.reject(new Error(`unexpected ${String(method)} ${String(path)}`));
  });
}
const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
const show = () => wrap(<NewPostForm csrfToken="csrf-1" />);
const creates = () => call.mock.calls.filter(([method]) => method === 'POST');

describe('new blog post form', () => {
  let assign: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    call.mockReset();
    assign = vi.fn();
    vi.stubGlobal('location', { assign });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('asks for a title before it creates anything', async () => {
    serve();
    show();
    await screen.findByRole('option', { name: 'Recipes › Ramadan' });
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
    expect(screen.getByRole('alert').textContent).toBe('Enter a title.');
    expect(creates()).toHaveLength(0);
  });

  it('offers the four types as one radio group that says the type cannot change', async () => {
    serve();
    show();
    const group = screen.getByRole('group', { name: 'Type (cannot be changed later)' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('value'))).toEqual([
      'product',
      'brand',
      'event',
      'news',
    ]);
    // Each type explains itself in one line, read with the radio.
    const product = within(group).getByRole('radio', { name: 'Product' });
    expect(product.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText(/A recipe, a how-to or a product story/u)).toBeTruthy();
    expect((product as HTMLInputElement).checked).toBe(true);
    await screen.findByRole('option', { name: 'News' });
  });

  it('lists categories with their subcategories, named by their path', async () => {
    serve();
    show();
    await screen.findByRole('option', { name: 'Recipes › Ramadan' });
    const select = screen.getByLabelText('Category (optional)');
    const labels = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(labels).toEqual(['None', 'Recipes', 'Recipes › Ramadan', 'News']);
  });

  it('changes the templates with the type, the first one chosen', async () => {
    serve();
    show();
    const start = screen.getByRole('group', { name: 'Start from' });
    expect(within(start).getByRole<HTMLInputElement>('radio', { name: 'Recipe' }).checked).toBe(
      true,
    );
    expect(within(start).getByRole('radio', { name: 'Product story' })).toBeTruthy();
    expect(within(start).getByRole('radio', { name: 'Blank' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'News' }));
    expect(within(start).queryByRole('radio', { name: 'Recipe' })).toBeNull();
    expect(
      within(start).getByRole<HTMLInputElement>('radio', { name: 'Announcement' }).checked,
    ).toBe(true);
    await screen.findByRole('option', { name: 'News' });
  });

  it('creates the draft with the type, category and template headings, and opens the editor', async () => {
    serve();
    show();
    await screen.findByRole('option', { name: 'Recipes › Ramadan' });
    fireEvent.click(screen.getByRole('radio', { name: 'News' }));
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: '  Same-day delivery  ' },
    });
    fireEvent.change(screen.getByLabelText('Category (optional)'), { target: { value: id(6) } });
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`/content/blog/${POST}?start=announcement`),
    );
    expect(call).toHaveBeenCalledWith(
      'POST',
      'blog/admin/posts',
      {
        kind: 'news',
        content: {
          title: 'Same-day delivery',
          excerpt: '',
          body: [{ type: 'heading', level: 2, text: 'What it means for you' }],
          categoryId: id(6),
        },
      },
      'csrf-1',
    );
  });

  it('creates an empty draft from Blank, with no category', async () => {
    serve();
    show();
    await screen.findByRole('option', { name: 'News' });
    fireEvent.click(screen.getByRole('radio', { name: 'Blank' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Spring' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/content/blog/${POST}`));
    expect(creates()[0]?.[2]).toEqual({
      kind: 'product',
      content: { title: 'Spring', excerpt: '', body: [] },
    });
  });

  it('still creates when the categories cannot be read, and says so', async () => {
    serve({ taxonomyFails: true });
    show();
    expect(await screen.findByText(/Categories could not be loaded/u)).toBeTruthy();
    expect(screen.queryByLabelText('Category (optional)')).toBeNull();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Spring' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
  });

  it('shows why a create was refused and stays on the form', async () => {
    serve({ create: { ok: false, failure: { status: 409, code: 'blog.slug-taken' } } });
    show();
    await screen.findByRole('option', { name: 'News' });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Taken' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/already used/u);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create draft' }).disabled).toBe(
      false,
    );
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('New post dialog of the list', () => {
  beforeEach(() => {
    call.mockReset();
    // jsdom has no modal dialog: open and close set the attribute.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });
  afterEach(cleanup);

  it('opens on New post, reads the categories only then, and Cancel closes it', async () => {
    serve();
    wrap(<NewPostButton csrfToken="csrf-1" />);
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'New post' }));
    const dialog = await screen.findByRole('dialog', { name: 'New post' });
    expect(within(dialog).getByRole('group', { name: 'Type (cannot be changed later)' }));
    await within(dialog).findByRole('option', { name: 'Recipes › Ramadan' });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Draft' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Opened again, it starts empty.
    fireEvent.click(screen.getByRole('button', { name: 'New post' }));
    const again = await screen.findByRole('dialog', { name: 'New post' });
    expect(within(again).getByLabelText<HTMLInputElement>('Title').value).toBe('');
    expect(creates()).toHaveLength(0);
  });
});
