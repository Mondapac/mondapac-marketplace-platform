import { describe, expect, it } from 'vitest';
import { helpPathsByFolder, mergeMessages, pickMessages } from './message-parts.ts';

const CATALOGUE = {
  nav: { home: 'Home' },
  orders: { list: { title: 'Orders', columns: ['Number', 'Total'] }, detail: { title: 'Order' } },
};

describe('pickMessages', () => {
  it('takes sections, single texts and lists, each in its place', () => {
    expect(pickMessages(CATALOGUE, ['nav', 'orders.detail.title', 'orders.list.columns'])).toEqual({
      nav: { home: 'Home' },
      orders: { detail: { title: 'Order' }, list: { columns: ['Number', 'Total'] } },
    });
  });

  it('leaves out a path the catalogue does not have, and never reads an inherited name', () => {
    expect(pickMessages(CATALOGUE, ['orders.gone', 'nav.home.deeper', 'constructor'])).toEqual({});
  });
});

describe('mergeMessages', () => {
  it('joins two parts of one section and changes neither', () => {
    const one = pickMessages(CATALOGUE, ['orders.list']);
    const other = pickMessages(CATALOGUE, ['orders.detail', 'nav']);
    const before = structuredClone([one, other, CATALOGUE]);
    expect(mergeMessages(one, other)).toEqual(CATALOGUE);
    expect([one, other, CATALOGUE]).toEqual(before);
  });

  it('keeps a list whole', () => {
    expect(mergeMessages({ a: ['x', 'y'] }, { a: ['z'] })).toEqual({ a: ['z'] });
  });
});

describe('helpPathsByFolder', () => {
  it('gives each Help text to the deepest folder that holds its page', () => {
    const paths = helpPathsByFolder(
      {
        pages: [
          { route: '/', slug: 'home' },
          { route: '/orders/[orderId]', slug: 'order' },
          { route: '/orders-archive', slug: 'archive' },
        ],
        tabbed: [{ slug: 't-orders', routes: ['/orders', '/orders/late'], tabs: [] }],
      },
      ['', '(shell)', '(shell)/orders', '(shell)/orders/late'],
      '(shell)',
    );
    expect(Object.fromEntries(paths)).toEqual({
      '(shell)': ['help.pages.home', 'help.pages.archive'],
      '(shell)/orders': ['help.pages.order', 'help.tabbed.t-orders'],
      '(shell)/orders/late': ['help.tabbed.t-orders'],
    });
  });
});
