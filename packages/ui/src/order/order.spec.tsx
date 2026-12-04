// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrderStepBar } from './order-step-bar.tsx';
import { buildOrderSteps, currentOrderStep } from './order-steps.ts';
import { PhotoZoom, QuantityBadge } from './photo-zoom.tsx';

afterEach(cleanup);

const T = '2026-10-14T09:00:00.000Z';
const NONE = { paidAt: null, acceptedAt: null, readyAt: null, shippedAt: null, deliveredAt: null };

describe('buildOrderSteps', () => {
  it('has five steps, four for a pickup order (no Shipped)', () => {
    expect(buildOrderSteps({ ...NONE, pickup: false }).map((s) => s.key)).toEqual([
      'paid',
      'accepted',
      'ready',
      'shipped',
      'delivered',
    ]);
    expect(buildOrderSteps({ ...NONE, pickup: true }).map((s) => s.key)).not.toContain('shipped');
  });

  it('takes the current step from the last step with a time, across a gap', () => {
    const steps = buildOrderSteps({ ...NONE, paidAt: T, readyAt: T, pickup: false });
    expect(currentOrderStep(steps)).toBe(2);
    expect(currentOrderStep(buildOrderSteps({ ...NONE, pickup: false }))).toBe(0);
  });
});

describe('OrderStepBar', () => {
  it('marks one current step and reads done or pending for a screen reader', () => {
    render(
      <OrderStepBar
        ariaLabel="Order progress"
        phoneText="Step 2 of 3"
        doneText=" (done)"
        pendingText=" (not yet)"
        current={1}
        steps={[
          { key: 'a', label: 'Paid', when: '1 Oct', reached: true },
          { key: 'b', label: 'Ready', when: '', reached: true },
          { key: 'c', label: 'Delivered', when: '', reached: false },
        ]}
      />,
    );
    const bar = screen.getByRole('list', { name: 'Order progress' });
    expect(bar.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    expect(within(bar).getByText('Delivered').querySelector('.sr-only')?.textContent).toBe(
      ' (not yet)',
    );
  });
});

describe('QuantityBadge', () => {
  it('is plain for one and a bold badge above one', () => {
    const { container } = render(<QuantityBadge quantity={1} />);
    expect(container.textContent).toBe('1');
    expect(screen.queryByTestId('qty-badge')).toBeNull();
    cleanup();
    render(<QuantityBadge quantity={3} />);
    expect(screen.getByTestId('qty-badge').textContent).toBe('× 3');
  });
});

describe('PhotoZoom', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });
  const props = {
    name: 'Dates',
    openLabel: 'View photo of Dates',
    closeLabel: 'Close',
    failedText: 'No',
  };

  it('opens the bigger size and closes again', () => {
    render(<PhotoZoom {...props} thumb="/t.jpg" medium="/m.jpg" />);
    fireEvent.click(screen.getByRole('button', { name: 'View photo of Dates' }));
    expect(screen.getByRole('img', { name: 'Dates' }).getAttribute('src')).toBe('/m.jpg');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('img', { name: 'Dates' })).toBeNull();
  });

  it('is not clickable without a photo or a bigger size', () => {
    render(<PhotoZoom {...props} thumb={null} medium={null} />);
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    render(<PhotoZoom {...props} thumb="/t.jpg" medium={null} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
