// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import { LIST } from '../../../test/site-menus-data.ts';
import { SiteMenusList } from './site-menus-list.tsx';

function mount(megaMenusLink = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SiteMenusList list={LIST} zone="Australia/Brisbane" megaMenusLink={megaMenusLink} />
    </NextIntlClientProvider>,
  );
}
afterEach(cleanup);

describe('the site menus list', () => {
  it('lists both menus, each opening its own editor', () => {
    mount();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    const left = within(rows[0]!);
    expect(left.getByRole('link', { name: 'Left menu' }).getAttribute('href')).toBe(
      '/content/menus/left',
    );
    expect(left.getByText('5 links')).toBeTruthy();
    expect(left.getByText('Published')).toBeTruthy();
    expect(left.getByText('Unpublished changes')).toBeTruthy();
    expect(left.getByText(/Sam Editor/)).toBeTruthy();
    const browse = within(rows[1]!);
    // The Browse menu keeps the older form until its own editor.
    expect(browse.getByRole('link', { name: 'Browse menu' }).getAttribute('href')).toBe(
      '/content/navigation',
    );
    expect(browse.getByText('0 shortcuts, all top categories')).toBeTruthy();
    expect(browse.getByText('Never changed')).toBeTruthy();
  });

  it('links to Mega menus only for who may open it', () => {
    mount();
    expect(screen.getByRole('link', { name: 'Mega menus' }).getAttribute('href')).toBe(
      '/content/mega-menus',
    );
    cleanup();
    mount(false);
    expect(screen.queryByRole('link', { name: 'Mega menus' })).toBeNull();
    expect(screen.getByText(/managed in Mega menus/)).toBeTruthy();
  });
});
