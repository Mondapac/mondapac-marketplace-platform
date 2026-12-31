// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LineThumb } from '../src/account/account-area.tsx';
import { ItemThumb } from '../src/cart/cart-parts.tsx';
import type { CartItem } from '../src/storefront/types.ts';

afterEach(cleanup);

const item = (imageUrl?: string): CartItem =>
  ({
    offerId: 'offer-1',
    name: 'Beef brisket, 1 kg',
    category: 'meat',
    quantity: 1,
    unitPrice: { amount: 4800, currency: 'AUD' },
    ...(imageUrl === undefined ? {} : { imageUrl }),
  }) as unknown as CartItem;

describe('ItemThumb (BUG-F12)', () => {
  it('shows the photo while it loads', () => {
    const { container } = render(<ItemThumb item={item('https://img.example/a.jpg')} />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://img.example/a.jpg');
  });

  it('falls back to the department illustration when the photo cannot be loaded', () => {
    const { container } = render(<ItemThumb item={item('https://img.example/a.jpg')} />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.cim svg')).not.toBeNull();
  });

  it('shows the illustration when the item has no photo', () => {
    const { container } = render(<ItemThumb item={item()} />);
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('LineThumb (the lines of an order)', () => {
  it('shows the photo, and the illustration once it cannot be loaded', () => {
    const { container } = render(
      <LineThumb imageUrl="https://img.example/a.jpg" category="meat" />,
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://img.example/a.jpg');
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.cim svg')).not.toBeNull();
  });
});
