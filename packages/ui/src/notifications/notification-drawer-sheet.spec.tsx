// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SOUND_DEFAULTS } from './device-sound.ts';
import { NotificationDrawer, type NotificationDrawerProps } from './notification-drawer.tsx';

const labels: NotificationDrawerProps['labels'] = {
  title: 'Notifications',
  close: 'Close notifications',
  filters: 'Show notifications',
  unread: 'Unread',
  read: 'Read',
  all: 'All',
  unreadCount: '3 unread',
  soundSettings: 'Sound settings',
  soundBack: 'Back to notifications',
  sound: {
    title: 'Sound on this device',
    caption: 'Saved at once',
    groups: { sound: { label: 'Order sound' } },
    volume: { label: 'Volume', normal: 'Normal', loud: 'Loud', maximum: 'Maximum' },
    deviceVolume: 'Also check the device',
    test: 'Test sound',
  },
  markAll: 'Mark all as read',
  loadMore: 'Show older',
  unreadItem: 'Unread',
  empty: {
    unread: { title: 'Nothing new', body: 'b' },
    read: { title: 'Nothing read yet', body: 'b' },
    all: { title: 'No notifications yet', body: 'b' },
  },
  error: 'Notifications could not be loaded.',
  retry: 'Try again',
  loading: 'Loading notifications',
};
const noop = () => {};
const drawer = (open: boolean) => (
  <NotificationDrawer
    open={open}
    onClose={noop}
    unread={3}
    filter="unread"
    onFilter={noop}
    list={{ kind: 'ready', items: [], hasMore: false, loadingMore: false }}
    onOpenItem={noop}
    onMarkAll={noop}
    markingAll={false}
    onLoadMore={noop}
    onRetry={noop}
    sound={{
      on: true,
      groups: [{ id: 'sound', on: true }],
      setGroup: noop,
      tone: 'rising',
      setTone: noop,
      volume: 'maximum',
      setVolume: noop,
      defaults: SOUND_DEFAULTS,
      test: noop,
      enable: noop,
    }}
    labels={labels}
  />
);

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

/** Whether an element, or something around it, steps aside below 640 px. */
const aside = (element: HTMLElement) => element.closest('.max-sm\\:hidden') !== null;

it('gives the sound settings a sheet of their own on a phone, with a way back', () => {
  const { rerender } = render(drawer(true));
  expect(aside(screen.getByText('Nothing new'))).toBe(false);
  const settings = screen.getByRole('button', { name: 'Sound settings' });
  fireEvent.click(settings);
  expect(aside(screen.getByText('Sound on this device'))).toBe(false);
  for (const name of ['Nothing new', 'Mark all as read', 'All']) {
    expect(aside(screen.getByText(name)), name).toBe(true);
  }
  fireEvent.click(screen.getByRole('button', { name: 'Back to notifications' }));
  expect(screen.queryByText('Sound on this device')).toBeNull();
  expect(aside(screen.getByText('Nothing new'))).toBe(false);
  expect(document.activeElement).toBe(settings);

  // The bell opens the notices, not the settings left open.
  fireEvent.click(settings);
  rerender(drawer(false));
  rerender(drawer(true));
  expect(screen.queryByText('Sound on this device')).toBeNull();
});
