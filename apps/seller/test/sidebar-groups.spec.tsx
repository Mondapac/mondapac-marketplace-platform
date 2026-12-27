// @vitest-environment jsdom
// The grouped sidebar of both panels: independent open and close, the cookie, the active group,
// keyboard movement and the icon rail.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { navSections, Sidebar, visibleNavItems, type NavConfig } from '@mondapac/ui';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sellerNav, sellerNavItems } from '../src/nav.ts';

const config: NavConfig = {
  groups: [
    { id: 'a', labelKey: 'nav.group.a', icon: 'inbox' },
    { id: 'b', labelKey: 'nav.group.b', icon: 'wallet' },
  ],
  items: [
    { id: 'home', labelKey: 'nav.home', icon: 'home', href: '/' },
    { id: 'a1', labelKey: 'nav.a1', icon: 'inbox', href: '/a1', group: 'a' },
    { id: 'a2', labelKey: 'nav.a2', icon: 'inbox', href: '/a2', group: 'a' },
    { id: 'b1', labelKey: 'nav.b1', icon: 'wallet', href: '/b1', group: 'b' },
    { id: 'b2', labelKey: 'nav.b2', icon: 'wallet', href: '/b2', group: 'b' },
  ],
};

function clearCookie() {
  document.cookie = 'mp-nav-open=; max-age=0; path=/';
}

function sidebar(props: { activeId?: string; openGroups?: readonly string[] } = {}) {
  return (
    <div className="group/rail" data-rail="false">
      <Sidebar
        panelName="Panel"
        items={visibleNavItems(config, new Set())}
        groups={config.groups}
        activeId={props.activeId ?? 'home'}
        label={(key) => key}
        openGroups={props.openGroups}
      />
    </div>
  );
}

const header = (name: string) => screen.getByRole('button', { name });
const expanded = (name: string) => header(name).getAttribute('aria-expanded');

beforeEach(clearCookie);
afterEach(cleanup);

describe('grouped sidebar', () => {
  it('starts with every group closed on a first visit, Dashboard active', () => {
    render(sidebar());
    expect(expanded('nav.group.a')).toBe('false');
    expect(expanded('nav.group.b')).toBe('false');
    expect(screen.queryByRole('link', { name: 'nav.a1' })).toBeNull();
    expect(screen.getByRole('link', { name: 'nav.home' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('opens and closes groups independently, so several can be open at once', () => {
    render(sidebar());
    fireEvent.click(header('nav.group.a'));
    fireEvent.click(header('nav.group.b'));
    expect(expanded('nav.group.a')).toBe('true');
    expect(expanded('nav.group.b')).toBe('true');
    expect(screen.getByRole('link', { name: 'nav.a1' })).toBeTruthy();
    fireEvent.click(header('nav.group.a'));
    expect(expanded('nav.group.a')).toBe('false');
    expect(expanded('nav.group.b')).toBe('true');
  });

  it('wires aria-controls to the list the header folds', () => {
    const { container } = render(sidebar({ openGroups: ['a'] }));
    const id = header('nav.group.a').getAttribute('aria-controls') as string;
    const list = container.querySelector(`[id="${id}"]`) as HTMLElement;
    expect(list.hidden).toBe(false);
    expect(list.querySelectorAll('a')).toHaveLength(2);
  });

  it('takes the open groups from the cookie value the server read', () => {
    render(sidebar({ openGroups: ['b'] }));
    expect(expanded('nav.group.a')).toBe('false');
    expect(expanded('nav.group.b')).toBe('true');
  });

  it('opens the group of the active page even when the cookie says closed', () => {
    render(sidebar({ activeId: 'b2', openGroups: [] }));
    expect(expanded('nav.group.b')).toBe('true');
    expect(screen.getByRole('link', { name: 'nav.b2' }).getAttribute('aria-current')).toBe('page');
  });

  it('writes the choice to the cookie', () => {
    render(sidebar());
    fireEvent.click(header('nav.group.b'));
    fireEvent.click(header('nav.group.a'));
    expect(decodeURIComponent(document.cookie)).toContain('mp-nav-open=a,b');
  });

  it('has no button that opens or closes every group', () => {
    render(sidebar());
    expect(screen.queryByRole('button', { name: /expand all|collapse all/i })).toBeNull();
  });

  it('moves focus with the arrow keys, Home and End across headers and open links', () => {
    render(sidebar({ openGroups: ['a'] }));
    const el = (name: string) =>
      screen.getAllByRole(name.startsWith('nav.group') ? 'button' : 'link', {
        name,
      })[0] as HTMLElement;
    el('nav.home').focus();
    fireEvent.keyDown(el('nav.home'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(el('nav.group.a'));
    fireEvent.keyDown(el('nav.group.a'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(el('nav.a1'));
    fireEvent.keyDown(el('nav.a1'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(el('nav.group.a'));
    fireEvent.keyDown(el('nav.group.a'), { key: 'End' });
    expect(document.activeElement).toBe(el('nav.group.b'));
    fireEvent.keyDown(el('nav.group.b'), { key: 'Home' });
    expect(document.activeElement).toBe(el('nav.home'));
  });

  it('skips the links of a closed group when moving', () => {
    render(sidebar());
    const a = header('nav.group.a');
    a.focus();
    fireEvent.keyDown(a, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(header('nav.group.b'));
  });

  it('opens with ArrowRight and closes with ArrowLeft on a header, mirrored in RTL', () => {
    const { container } = render(sidebar());
    const a = header('nav.group.a');
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    expect(expanded('nav.group.a')).toBe('true');
    fireEvent.keyDown(a, { key: 'ArrowLeft' });
    expect(expanded('nav.group.a')).toBe('false');
    container.querySelector('nav')?.setAttribute('dir', 'rtl');
    fireEvent.keyDown(a, { key: 'ArrowLeft' });
    expect(expanded('nav.group.a')).toBe('true');
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    expect(expanded('nav.group.a')).toBe('false');
  });

  it('opens a group when its icon is pressed on the rail, even if it was open', () => {
    const { container } = render(sidebar({ openGroups: ['a'] }));
    const panel = container.querySelector('[data-rail]') as HTMLElement;
    panel.dataset.rail = 'true';
    fireEvent.pointerDown(header('nav.group.a'));
    fireEvent.click(header('nav.group.a'));
    expect(expanded('nav.group.a')).toBe('true');
    fireEvent.pointerDown(header('nav.group.b'));
    fireEvent.click(header('nav.group.b'));
    expect(expanded('nav.group.b')).toBe('true');
  });

  it('shows on the rail the group icon and hides the links of the group', () => {
    render(sidebar({ openGroups: ['a'] }));
    const list = document.getElementById(
      header('nav.group.a').getAttribute('aria-controls') as string,
    );
    expect(list?.className).toContain('group-data-[rail=true]/rail:hidden');
    expect(header('nav.group.a').querySelector('span')?.className).toContain(
      'group-data-[rail=true]/rail:sr-only',
    );
  });

  it('gives a header the control height and no motion with reduced motion', () => {
    render(sidebar());
    expect(header('nav.group.a').className).toContain('min-h-(--mp-size-control)');
    expect(header('nav.group.a').innerHTML).toContain('motion-reduce:transition-none');
  });
});

describe('seller menu structure', () => {
  const ALL = [...sellerNav.items.flatMap((item) => item.anyOf ?? []), 'catalog.own-product.edit'];
  const WORK = [
    's_home',
    's_tasks',
    's_orders',
    's_products',
    's_offers',
    's_import',
    's_discounts',
    's_campaigns',
    's_invite_customers',
    's_perks',
    's_extra_points',
    's_refer_seller',
    's_categories',
    's_suggestions',
    's_tag_suggestions',
    's_customers',
    's_reviews',
    's_performance',
    's_earnings',
    's_payout',
  ];

  it('shows daily work in the menu and Settings in the footer, and only setup before approval', () => {
    const ids = (state: 'approved' | 'pending') =>
      sellerNavItems(state, ALL).map((item) => item.id);
    expect(ids('approved')).toEqual([...WORK, 's_settings']);
    expect(ids('pending')).toEqual(['s_setup']);
    expect(sellerNavItems('pending', ALL).some((item) => item.placement === 'footer')).toBe(false);
  });

  it('shows Import only with both the import key and the product edit key', () => {
    const ids = (keys: string[]) => sellerNavItems('approved', keys).map((item) => item.id);
    expect(ids(['catalog.own-import.run', 'catalog.own-product.edit'])).toContain('s_import');
    expect(ids(['catalog.own-import.run'])).not.toContain('s_import');
    expect(ids(['catalog.own-product.edit'])).not.toContain('s_import');
    expect(ids(['catalog.own-product.view'])).not.toContain('s_import');
  });

  it('moves the set-once pages out of the menu, and personal Security out of the sidebar', () => {
    const all = sellerNav.items.map((item) => item.id);
    for (const gone of ['s_stock', 's_store_profile', 's_team', 's_delivery']) {
      expect(all, gone).not.toContain(gone);
    }
    expect(sellerNav.items.some((item) => item.href === '/account/security')).toBe(false);
    expect(sellerNav.groups?.map((group) => group.id)).toEqual([
      'sales',
      'catalogue',
      'marketing',
      'requests',
      'customers',
      'accounting',
    ]);
  });

  it('orders the menu: Dashboard, Orders, Catalogue, Marketing, Requests, Customers, Performance, Accounting', () => {
    const everyKey = new Set(ALL);
    const sections = navSections(sellerNav.groups, visibleNavItems(sellerNav, everyKey));
    expect(
      sections.map((section) =>
        section.kind === 'group'
          ? [section.group.id, section.items.map((item) => item.id)]
          : section.item.id,
      ),
    ).toEqual([
      's_home',
      's_tasks',
      's_orders',
      ['catalogue', ['s_products', 's_offers', 's_import']],
      [
        'marketing',
        [
          's_discounts',
          's_campaigns',
          's_invite_customers',
          's_perks',
          's_extra_points',
          's_refer_seller',
        ],
      ],
      ['requests', ['s_categories', 's_suggestions', 's_tag_suggestions']],
      ['customers', ['s_customers', 's_reviews']],
      's_performance',
      ['accounting', ['s_earnings', 's_payout']],
      's_settings',
      's_setup',
    ]);
  });

  it('keeps the order when permissions hide items', () => {
    const ids = (keys: string[]) =>
      navSections(sellerNav.groups, sellerNavItems('approved', keys))
        .map((section) => (section.kind === 'group' ? section.group.id : section.item.id))
        .filter((id) => id !== 's_settings');
    expect(
      ids(['reviews.seller.view', 'ordering.seller-order.view', 'catalog.own-category.propose']),
    ).toEqual(['s_home', 's_tasks', 's_orders', 's_categories', 's_reviews', 's_performance']);
  });

  it('shows Marketing as a group from two visible items, and one item flat', () => {
    const section = (keys: string[]) =>
      navSections(sellerNav.groups, sellerNavItems('approved', keys))
        .map((entry) =>
          entry.kind === 'group' ? [entry.group.id, entry.items.map((i) => i.id)] : entry.item.id,
        )
        .find((entry) => /^(marketing|s_invite_customers|s_perks)/.test(String(entry)));
    expect(section(['promotions.own-promotion.manage'])).toEqual([
      'marketing',
      ['s_discounts', 's_campaigns', 's_perks'],
    ]);
    expect(section(['customers.seller-invite-link.manage'])).toBe('s_invite_customers');
    // The commission card alone opens Exclusive perks for a member who sees the earnings.
    expect(section(['commission-payouts.earnings.view'])).toBe('s_perks');
    expect(section(['catalog.own-product.view'])).toBeUndefined();
  });

  it('pins one Settings item to the footer for any settings view key', () => {
    const footer = sellerNav.items.filter((item) => item.placement === 'footer');
    expect(footer.map((item) => [item.id, item.href, item.group])).toEqual([
      ['s_settings', '/settings', undefined],
    ]);
    const ids = (keys: string[]) => sellerNavItems('approved', keys).map((item) => item.id);
    for (const key of [
      'sellers.store-profile.view',
      'inventory.stock.view',
      'identity.team-member.view',
    ]) {
      expect(ids([key]), key).toContain('s_settings');
    }
    // Payout account is its own menu item under Accounting (menu design v2), not a settings page.
    expect(ids(['payments.payout-account.view'])).toContain('s_payout');
    expect(ids(['payments.payout-account.view'])).not.toContain('s_settings');
  });

  it('hides Settings without a view key; manage keys and work keys alone do not show it', () => {
    const ids = (keys: string[]) => sellerNavItems('approved', keys).map((item) => item.id);
    expect(ids([])).not.toContain('s_settings');
    expect(ids(['inventory.source.edit', 'catalog.own-product.view'])).not.toContain('s_settings');
    // The keys of the two pages that left Settings for Marketing no longer open it.
    expect(
      ids(['customers.seller-invite-link.manage', 'promotions.own-promotion.manage']),
    ).not.toContain('s_settings');
    // Who sees orders sets the sound of their device there (Order alerts).
    expect(ids(['ordering.seller-order.view'])).toContain('s_settings');
  });
});
