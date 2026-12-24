// @vitest-environment jsdom
import { Toaster } from '@mondapac/ui';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { BlockEditor } from './block-editor.tsx';
import type { EditBlock, NewBlockType } from './editor-model.ts';
import { agree } from '../../../test/confirm-question.ts';

const call = vi.mocked(callApi);
let latest: readonly EditBlock[] = [];

function Harness({
  start,
  disabled = false,
  offered,
}: {
  start: EditBlock[];
  disabled?: boolean;
  offered?: readonly NewBlockType[];
}) {
  const [blocks, setBlocks] = useState<readonly EditBlock[]>(start);
  latest = blocks;
  return (
    <BlockEditor
      blocks={blocks}
      onChange={setBlocks}
      disabled={disabled}
      reasonAt={() => undefined}
      canUpload={false}
      csrfToken="csrf-1"
      sellerField={(block) => <p>Seller field {block.sellerId}</p>}
      {...(offered === undefined ? {} : { offered })}
    />
  );
}

function show(start: EditBlock[], disabled = false, offered?: readonly NewBlockType[]) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Harness start={start} disabled={disabled} {...(offered === undefined ? {} : { offered })} />
      <Toaster labels={{ region: 'Action notifications', close: 'Close notification' }} />
    </NextIntlClientProvider>,
  );
}

const para = (key: string, text: string): EditBlock => ({ key, type: 'paragraph', text });
const names = () =>
  screen
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('aria-label'))
    .filter((label) => label?.startsWith('Block'));
const said = () => screen.getAllByRole('status').map((node) => node.textContent);
const texts = () => latest.map((block) => ('text' in block ? block.text : block.type));

describe('blog block editor (blocks v2)', () => {
  beforeEach(() => {
    call.mockReset();
    call.mockResolvedValue({ ok: true, status: 200, body: { items: [], total: 0 } } as never);
  });
  afterEach(() => cleanup());

  it('adds a block between two blocks and focuses it', () => {
    show([para('a', 'One'), para('b', 'Two')]);
    fireEvent.click(screen.getByRole('button', { name: 'Add block after block 1' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tip' }));
    expect(names()).toEqual(['Block 1: Paragraph', 'Block 2: Tip', 'Block 3: Paragraph']);
    const tip = screen.getByRole('listitem', { name: 'Block 2: Tip' });
    expect(tip.contains(document.activeElement)).toBe(true);
    expect(said()).toContain('Block 2 added: Tip.');
  });

  it('adds at the start and offers every block type', () => {
    show([para('a', 'One')]);
    fireEvent.click(screen.getByRole('button', { name: 'Add block at the start' }));
    const menu = screen.getByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Paragraph',
      'Heading',
      'List',
      'Quote',
      'Tip',
      'Image',
      'Product cards',
      'Seller card',
    ]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Quote' }));
    expect(names()).toEqual(['Block 1: Quote', 'Block 2: Paragraph']);
  });

  it('opens the "/" menu in a paragraph: arrows move, Enter chooses', () => {
    show([para('a', '')]);
    const field = screen.getByRole('combobox', { name: 'Text' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '/' } });
    expect(field.getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox', { name: 'Block types' });
    expect(within(list).getAllByRole('option')).toHaveLength(8);
    fireEvent.change(field, { target: { value: '/ti' } });
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['TipA short highlighted note']);
    fireEvent.change(field, { target: { value: '/' } });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.getAttribute('aria-activedescendant')).toBe(
      within(list).getByRole('option', { name: /Heading/u }).id,
    );
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(names()).toEqual(['Block 1: Heading']);
    expect(latest[0]).toMatchObject({ type: 'heading', text: '' });
  });

  it('closes the "/" menu with Esc and keeps the typed text', () => {
    show([para('a', '')]);
    const field = screen.getByRole('combobox', { name: 'Text' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '/pro' } });
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(texts()).toEqual(['/pro']);
  });

  it('moves the block the focus is in with Alt+Up and Alt+Down, keeping the focus', () => {
    show([para('a', 'One'), para('b', 'Two'), para('c', 'Three')]);
    const two = screen.getByDisplayValue('Two');
    two.focus();
    fireEvent.keyDown(two, { key: 'ArrowUp', altKey: true });
    expect(texts()).toEqual(['Two', 'One', 'Three']);
    expect(document.activeElement).toBe(two);
    expect(said()).toContain('Paragraph moved to place 1 of 3.');
    fireEvent.keyDown(two, { key: 'ArrowDown', altKey: true });
    fireEvent.keyDown(two, { key: 'ArrowDown', altKey: true });
    expect(texts()).toEqual(['One', 'Three', 'Two']);
    // At the end, nothing moves.
    fireEvent.keyDown(two, { key: 'ArrowDown', altKey: true });
    expect(texts()).toEqual(['One', 'Three', 'Two']);
  });

  it('duplicates a block after itself', () => {
    show([para('a', 'One'), para('b', 'Two')]);
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate block 1' }));
    expect(texts()).toEqual(['One', 'One', 'Two']);
    expect(new Set(latest.map((block) => block.key)).size).toBe(3);
  });

  it('changes the type of a text block and keeps its text', () => {
    show([para('a', 'Rest the lamb')]);
    fireEvent.click(screen.getByRole('button', { name: 'Change type of block 1 (Paragraph)' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Tip' }));
    expect(latest[0]).toMatchObject({ key: 'a', type: 'tip', text: 'Rest the lamb' });
  });

  it('deletes a block, moves the focus to the one before, and Undo brings it back', async () => {
    show([para('a', 'One'), para('b', 'Two'), para('c', 'Three')]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete block 2' }));
    await agree();
    expect(texts()).toEqual(['One', 'Three']);
    expect(document.activeElement).toBe(screen.getByDisplayValue('One'));
    const note = screen.getByRole('region', { name: 'Action notifications' });
    expect(within(note).getByText('Block deleted')).toBeTruthy();
    act(() => {
      fireEvent.click(within(note).getByRole('button', { name: 'Undo' }));
    });
    expect(texts()).toEqual(['One', 'Two', 'Three']);
    expect(document.activeElement).toBe(screen.getByDisplayValue('Two'));
  });

  it('moves the focus to Add block when the last block is deleted', async () => {
    show([para('a', 'One')]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete block 1' }));
    await agree();
    expect(latest).toEqual([]);
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Add block at the end' }),
    );
  });

  it('adds product cards with the shared product picker and a seller card through its field', () => {
    show([]);
    fireEvent.click(screen.getByRole('button', { name: 'Add block at the end' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Product cards' }));
    expect(screen.getByText(/Price and stock are read live/u)).toBeTruthy();
    expect(latest[0]).toMatchObject({ type: 'product_cards', productIds: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Add block at the end' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Seller card' }));
    expect(screen.getByText('Seller field')).toBeTruthy();
  });

  it('offers no bar, handle or Add block while the post cannot be edited', () => {
    show([para('a', 'One'), para('b', 'Two')], true);
    expect(screen.queryByRole('button', { name: /Add block/u })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete block/u })).toBeNull();
    expect(screen.queryByRole('button', { name: /Drag block/u })).toBeNull();
    const field = screen.getByDisplayValue('One');
    fireEvent.keyDown(field, { key: 'ArrowDown', altKey: true });
    expect(texts()).toEqual(['One', 'Two']);
  });

  it('focuses the text of a new heading and the items of a new list, not their style select', () => {
    show([para('a', 'One')]);
    fireEvent.click(screen.getByRole('button', { name: 'Add block at the end' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Heading' }));
    const heading = screen.getByRole('listitem', { name: 'Block 2: Heading' });
    expect(document.activeElement).toBe(within(heading).getByRole('textbox', { name: /^Text/u }));
    fireEvent.click(screen.getByRole('button', { name: 'Add block at the end' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'List' }));
    const list = screen.getByRole('listitem', { name: 'Block 3: List' });
    expect(document.activeElement).toBe(within(list).getByRole('textbox', { name: /^Items/u }));
    fireEvent.click(screen.getByRole('button', { name: 'Add block at the end' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tip' }));
    const tip = screen.getByRole('listitem', { name: 'Block 4: Tip' });
    expect(document.activeElement).toBe(within(tip).getByRole('textbox', { name: /^Text/u }));
  });

  it('focuses the text of a heading chosen in the "/" menu', () => {
    show([para('a', '')]);
    const field = screen.getByRole('combobox', { name: 'Text' });
    field.focus();
    fireEvent.change(field, { target: { value: '/heading' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    const heading = screen.getByRole('listitem', { name: 'Block 1: Heading' });
    expect(document.activeElement).toBe(within(heading).getByRole('textbox', { name: /^Text/u }));
  });

  it('shows the "/" menu only while the paragraph has the focus', () => {
    show([para('a', '/')]);
    expect(screen.queryByRole('listbox')).toBeNull();
    const field = screen.getByRole('combobox', { name: 'Text' });
    fireEvent.focus(field);
    expect(screen.getByRole('listbox', { name: 'Block types' })).toBeTruthy();
    fireEvent.blur(field);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field.getAttribute('aria-expanded')).toBe('false');
  });

  it('offers Undo when a type change leaves typed text out', () => {
    show([{ key: 'q', type: 'quote', text: 'Eat well', by: 'Grandma' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Change type of block 1 (Quote)' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Paragraph' }));
    expect(latest[0]).toMatchObject({ type: 'paragraph', text: 'Eat well' });
    const note = screen.getByRole('region', { name: 'Action notifications' });
    expect(within(note).getByText(/Some text did not fit/u)).toBeTruthy();
    act(() => {
      fireEvent.click(within(note).getByRole('button', { name: 'Undo' }));
    });
    expect(latest[0]).toEqual({ key: 'q', type: 'quote', text: 'Eat well', by: 'Grandma' });
  });

  it('offers only the block types the session may pick', () => {
    const offered: NewBlockType[] = ['paragraph', 'heading', 'list', 'quote', 'tip', 'image'];
    show([para('a', '')], false, offered);
    fireEvent.click(screen.getByRole('button', { name: 'Add block at the end' }));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).not.toContain('Product cards');
    expect(items.map((item) => item.textContent)).not.toContain('Seller card');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    const field = screen.getByRole('combobox', { name: 'Text' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '/card' } });
    expect(screen.getByText('No block type matches.')).toBeTruthy();
  });
});
