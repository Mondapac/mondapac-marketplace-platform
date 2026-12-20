// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { AttributesSection } from './attributes-section.tsx';
import type { FormField } from './types.ts';

// The Brand field of the platform product form (brands v2 phase 4): the admin picker route, the
// brand list as suggestions, any text kept, and the line that says whether it is linked.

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

function Form({ initial }: { initial: string }) {
  const [value, setValue] = useState<unknown>(initial);
  return (
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <AttributesSection
        fields={[brandField]}
        inputs={{ brand: value as string }}
        defaultLocale="en-AU"
        refused={[]}
        labels={{}}
        categoryChosen
        onChange={(_code, next) => setValue(next)}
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

describe('admin Brand field', () => {
  it('reads the admin picker and says an alias will be linked to its brand', async () => {
    vi.mocked(callApi).mockResolvedValue({
      ok: true,
      status: 200,
      body: { items: [], match: { id: '0190a000-0000-7000-8000-0000000000c1', name: 'Acme Tea' } },
    });
    render(<Form initial="Akme" />);
    await settle();
    expect(vi.mocked(callApi)).toHaveBeenCalledWith(
      'GET',
      'catalog/admin/brand-picker?search=Akme',
    );
    expect(screen.getByRole('status').textContent).toBe('Will be linked to the brand Acme Tea.');
  });

  it('keeps a text that is not in the list and points to Unlinked names', async () => {
    vi.mocked(callApi).mockResolvedValue({
      ok: true,
      status: 200,
      body: { items: [], match: null },
    });
    render(<Form initial="" />);
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Brand' });
    fireEvent.change(input, { target: { value: 'Grandma Label' } });
    await settle();
    expect(input.value).toBe('Grandma Label');
    expect(screen.getByRole('status').textContent).toContain('Unlinked names');
  });
});
