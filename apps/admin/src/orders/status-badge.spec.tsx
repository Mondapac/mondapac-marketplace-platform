// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { FulfilmentBadge } from './status-badge.tsx';

afterEach(() => cleanup());

const show = (props: { pickup?: boolean; cancelled?: boolean }) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <FulfilmentBadge fulfilment="delivered" {...props} />
    </NextIntlClientProvider>,
  );

describe('the fulfilment badge of a seller part', () => {
  it('reads Delivered for a delivery and Collected for a pickup (BUG-F06)', () => {
    show({});
    expect(screen.getByText('Delivered')).toBeTruthy();
    cleanup();
    show({ pickup: true });
    expect(screen.getByText('Collected')).toBeTruthy();
    expect(screen.queryByText('Delivered')).toBeNull();
  });
});
