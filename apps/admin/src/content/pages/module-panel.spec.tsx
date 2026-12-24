// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { ModulePanel } from './module-panel.tsx';
import type { PageProblem } from './use-page-command.ts';
import { agree } from '../../../test/confirm-question.ts';

const onSave = vi.fn();
const onClose = vi.fn();

const view = (
  module: string,
  initial: Record<string, unknown> | null,
  problem: PageProblem | null = null,
) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <ModulePanel
      module={module}
      name="Module"
      place="Main · Section 1"
      initial={initial}
      problem={problem}
      banner={null}
      stale={false}
      pending={false}
      onSave={onSave}
      onClose={onClose}
    />
  </NextIntlClientProvider>
);

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save to draft' });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const title = () => screen.getByLabelText<HTMLInputElement>(/^Title/);
const type = (value: string) => fireEvent.change(title(), { target: { value } });
const asked = () => screen.queryByText('Discard changes?') !== null;
const faq = (count: number) => ({
  items: Array.from({ length: count }, (_, n) => ({
    question: `Question ${n + 1}?`,
    answer: [{ text: 'Yes.' }],
  })),
});
const row = (name: string | RegExp) => screen.getByRole('button', { name, expanded: false });
const opened = () =>
  screen.queryAllByRole('button', { expanded: true }).map((button) => button.textContent);

describe('the module panel', () => {
  it('saves an existing module only once something changed', () => {
    render(view('banner', { title: 'Ramadan' }));
    expect(save().disabled).toBe(true);
    type('Eid');
    expect(save().disabled).toBe(false);
    expect(screen.getByText('Unsaved changes.')).toBeTruthy();
    type('Ramadan');
    expect(save().disabled).toBe(true);
    expect(screen.queryByText('Unsaved changes.')).toBeNull();
  });

  it('can save a new module at once', () => {
    render(view('sellers-near-you', null));
    press('Save to draft');
    expect(onSave).toHaveBeenCalledWith({ limit: 8 });
  });

  it('closes at once when nothing was typed', () => {
    render(view('banner', { title: 'Ramadan' }));
    press('Close');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(asked()).toBe(false);
  });

  it.each(['Close', 'Cancel', 'Escape'])('asks before %s would drop what was typed', (way) => {
    render(view('banner', { title: 'Ramadan' }));
    type('Eid');
    if (way === 'Escape') fireEvent.keyDown(title(), { key: 'Escape' });
    else press(way);
    expect(asked()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    press('Keep editing');
    expect(asked()).toBe(false);
    expect(title().value).toBe('Eid');
    press('Close');
    press('Discard');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('has the browser ask before a reload drops what was typed', () => {
    render(view('banner', { title: 'Ramadan' }));
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    type('Eid');
    expect(leave()).toBe(true);
  });

  it('shows a short list open', () => {
    render(view('faq', faq(2)));
    expect(opened()).toEqual([]);
    expect(screen.queryAllByRole('button', { expanded: false })).toHaveLength(0);
  });

  it('folds a longer list, one item open at a time, each named by its question', () => {
    render(view('faq', faq(3)));
    expect(opened()).toEqual([]);
    fireEvent.click(row('Question 1?'));
    fireEvent.click(row('Question 2?'));
    expect(opened()).toEqual(['Question 2?']);
  });

  it('opens a new item and keeps the open one with its row when it moves', async () => {
    render(view('faq', faq(3)));
    press('Add item');
    expect(opened()).toEqual(['Item 4']);
    press('Move Item 4 up');
    expect(opened()).toEqual(['Item 3']);
    press('Remove Item 1');
    await agree();
    expect(opened()).toEqual(['Item 2']);
  });

  it('marks a closed item that has a picture', () => {
    const items = [{ title: 'A', image: { ref: 'apple' } }, { title: 'B' }, { title: 'C' }];
    render(view('tiles', { items }));
    expect(row('A').querySelectorAll('svg')).toHaveLength(2);
    expect(row('B').querySelectorAll('svg')).toHaveLength(1);
  });

  it('opens every item a refused save names, and keeps them open', async () => {
    const view3 = view('faq', faq(4));
    const { rerender } = render(view3);
    rerender(
      view('faq', faq(4), {
        status: 400,
        code: 'validation.failed',
        fields: [
          { path: 'config.items[1].question', code: 'required' },
          { path: 'config.items[3].question', code: 'required' },
        ],
      }),
    );
    expect(opened()).toEqual(['Question 2?', 'Question 4?']);
    press('Question 2?');
    expect(opened()).toEqual(['Question 2?', 'Question 4?']);
    const second = screen.getByRole('button', { name: 'Question 2?' });
    const body = document.getElementById(second.getAttribute('aria-controls')!)!;
    await waitFor(() =>
      expect(document.activeElement).toBe(within(body).getByLabelText(/^Question/)),
    );
  });
});
