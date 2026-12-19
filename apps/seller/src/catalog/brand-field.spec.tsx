// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { AttributesSection } from './attributes-section.tsx';
import type { BrandPickAnswer } from './brand-field.tsx';
import type { FormField } from './types.ts';

// The Brand field of the seller's product form (brands v2 phase 4): the brand list as suggestions,
// any text still allowed, and the line under the field that says whether the text is linked.

const brandField: FormField = {
  code: 'brand',
  dataType: 'text',
  localizable: false,
  required: true,
  isVariantOption: false,
  bounds: { maxLength: 80 },
  names: { 'en-AU': 'Brand' },
  options: [],
};

const answer = (body: BrandPickAnswer) => ({ ok: true as const, status: 200, body });
const ACME = { id: '0190a000-0000-7000-8000-0000000000c1', name: 'Acme Tea' };

function Form({ initial, onChange }: { initial: string; onChange?: (value: unknown) => void }) {
  const [value, setValue] = useState<unknown>(initial);
  return (
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <AttributesSection
        fields={[brandField]}
        units={[]}
        inputs={{ brand: value as string }}
        locales={['en-AU']}
        defaultLocale="en-AU"
        refused={[]}
        onChange={(_code, next) => {
          setValue(next);
          onChange?.(next);
        }}
        productId="0190a000-0000-7000-8000-0000000000a1"
        csrfToken="csrf-1"
        suggestions={[]}
        onSuggested={vi.fn()}
      />
    </NextIntlClientProvider>
  );
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.mocked(callApi).mockReset();
});

const settle = () =>
  act(async () => {
    await vi.runAllTimersAsync();
  });

describe('seller Brand field', () => {
  it('says a stored text is linked to a brand of the list', async () => {
    vi.mocked(callApi).mockResolvedValue(
      answer({ items: [{ ...ACME, slug: 'acme-tea', matchedAlias: null }], match: ACME }),
    );
    render(<Form initial="Acme Tea" />);
    await settle();
    expect(vi.mocked(callApi)).toHaveBeenCalledWith(
      'GET',
      'catalog/seller/brand-picker?search=Acme+Tea',
    );
    expect(screen.getByRole('status').textContent).toBe('Linked to the brand Acme Tea.');
  });

  it('keeps a text that is not in the list and says the team links it later', async () => {
    vi.mocked(callApi).mockResolvedValue(answer({ items: [], match: null }));
    const onChange = vi.fn();
    render(<Form initial="" onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Brand' });
    fireEvent.change(input, { target: { value: 'Grandma Label' } });
    await settle();
    expect(onChange).toHaveBeenLastCalledWith('Grandma Label');
    expect(input.value).toBe('Grandma Label');
    expect(screen.getByRole('status').textContent).toContain('Not in the brand list yet');
  });

  it('offers brands found by another spelling and puts the brand name in the field', async () => {
    vi.mocked(callApi).mockImplementation((_method, path) =>
      Promise.resolve(
        path.includes('search=Acme+Tea')
          ? answer({ items: [], match: ACME })
          : answer({
              items: [{ ...ACME, slug: 'acme-tea', matchedAlias: 'Akme' }],
              match: null,
            }),
      ),
    );
    render(<Form initial="" />);
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Brand' });
    fireEvent.change(input, { target: { value: 'akm' } });
    await settle();
    expect(screen.getByText('Also written as Akme')).toBeTruthy();
    fireEvent.click(screen.getByRole('option'));
    await settle();
    expect(input.value).toBe('Acme Tea');
    expect(screen.getByRole('status').textContent).toBe('Linked to the brand Acme Tea.');
  });

  it('shows nothing under the field when the picker cannot be read', async () => {
    vi.mocked(callApi).mockResolvedValue({ ok: false, failure: { status: 503, code: 'x' } });
    render(<Form initial="Acme Tea" />);
    await settle();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
