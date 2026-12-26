// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguageSelect, rememberLanguage } from './language-select.tsx';
import { LanguagePreviewBar } from './preview-bar.tsx';

afterEach(() => {
  cleanup();
  rememberLanguage(null);
});

it('names each language in itself and tells which one was chosen', () => {
  const onChoose = vi.fn();
  render(
    <LanguageSelect
      label="Language"
      languages={['en', 'fa', 'xx']}
      value="en"
      onChoose={onChoose}
      error="Not saved."
    />,
  );
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Language' });
  // A code this release has no name for is left out.
  expect([...select.options].map((option) => option.text)).toEqual(['English', 'فارسی']);
  expect([select.options[1]!.lang, select.options[1]!.dir]).toEqual(['fa', 'rtl']);
  fireEvent.change(select, { target: { value: 'fa' } });
  expect(onChoose).toHaveBeenCalledExactlyOnceWith('fa');
  expect(select.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
});

it('keeps the focus while it saves, ignores another choice, then says the new language', () => {
  const onChoose = vi.fn();
  const row = (busy: boolean) => (
    <LanguageSelect
      label="Language"
      languages={['en', 'fa']}
      value="fa"
      onChoose={onChoose}
      busy={busy}
      status="The panel is now in فارسی."
    />
  );
  const { rerender } = render(row(true));
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Language' });
  select.focus();
  expect([select.disabled, select.getAttribute('aria-busy')]).toEqual([false, 'true']);
  fireEvent.change(select, { target: { value: 'en' } });
  expect(onChoose).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toBe('');
  rerender(row(false));
  expect(screen.getByRole('status').textContent).toBe('The panel is now in فارسی.');
  expect(document.activeElement).toBe(select);
});

it('keeps a language the platform knows, and forgets it for English', () => {
  rememberLanguage('fa');
  expect(document.cookie).toBe('mp-language=fa');
  rememberLanguage('en');
  expect(document.cookie).toBe('');
  rememberLanguage('fa; domain=evil.example');
  expect(document.cookie).toBe('');
});

it('leaves a preview with a plain form, so without a script too', () => {
  render(
    <LanguagePreviewBar
      language="fa"
      labels={{ title: 'Language preview:', note: 'Only here.', exit: 'Exit preview' }}
      exitAction="/language-preview/exit"
    />,
  );
  const bar = screen.getByRole('region', { name: 'Language preview' });
  expect(bar.textContent).toContain('Language preview: فارسی. Only here.');
  // Its words are English on a page in any language.
  expect([bar.lang, bar.dir]).toEqual(['en', 'ltr']);
  const form = screen.getByRole<HTMLButtonElement>('button', { name: 'Exit preview' }).form!;
  expect([form.method, form.getAttribute('action')]).toEqual(['post', '/language-preview/exit']);
});
