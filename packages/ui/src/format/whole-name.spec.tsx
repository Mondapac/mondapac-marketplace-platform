// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CheckboxRow } from '../form/checkbox-row.tsx';
import { PageHeader } from '../help/page-header.tsx';

afterEach(cleanup);

describe('a title or label that may be a name', () => {
  it('keeps a Latin name in its own order', () => {
    render(<PageHeader title="1 kg" />);
    expect(screen.getByRole('heading', { name: '1 kg' }).innerHTML).toBe('<bdi>1 kg</bdi>');
    render(<CheckboxRow label="1 kg" />);
    expect(screen.getByRole('checkbox', { name: '1 kg' })).toBeTruthy();
    expect(screen.getAllByText('1 kg')[1]?.tagName).toBe('BDI');
  });

  it('leaves the words of a right-to-left language, also after a Latin first word', () => {
    render(<PageHeader title="SEO و جست‌وجو" />);
    expect(screen.getByRole('heading').innerHTML).toBe('SEO و جست‌وجو');
  });
});
