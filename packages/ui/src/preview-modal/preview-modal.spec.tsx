// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreviewModal } from './preview-modal.tsx';

beforeEach(() => {
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

const labels = { desktop: 'Desktop', mobile: 'Mobile', device: 'Preview size', close: 'Close' };

function mount(open: boolean, onClose = () => {}) {
  return (
    <PreviewModal
      open={open}
      onClose={onClose}
      title="Preview"
      unsavedNote="Unsaved."
      labels={labels}
    >
      {(device) => <p data-testid="body">{device}</p>}
    </PreviewModal>
  );
}

describe('PreviewModal', () => {
  it('draws nothing while closed and the desktop content when open', () => {
    const { rerender } = render(mount(false));
    expect(screen.queryByTestId('body')).toBeNull();
    rerender(mount(true));
    expect(screen.getByTestId('body').textContent).toBe('desktop');
    expect(screen.getByText('Unsaved.')).toBeTruthy();
  });

  it('switches device with aria-pressed and starts on Desktop at each opening', () => {
    const { rerender } = render(mount(true));
    fireEvent.click(screen.getByRole('button', { name: 'Mobile' }));
    expect(screen.getByRole('button', { name: 'Mobile' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByTestId('body').textContent).toBe('mobile');
    rerender(mount(false));
    rerender(mount(true));
    expect(screen.getByTestId('body').textContent).toBe('desktop');
  });

  it('closes from the button, Escape and the backdrop', () => {
    const onClose = vi.fn();
    render(mount(true, onClose));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    dialog.getBoundingClientRect = () => ({ left: 10, right: 20, top: 10, bottom: 20 }) as DOMRect;
    fireEvent.click(dialog, { clientX: 0, clientY: 0 });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('offers the sizes asked for, Tablet at 768px, with the caller’s controls on the same row', () => {
    render(
      <PreviewModal<'desktop' | 'tablet' | 'mobile'>
        open
        onClose={() => {}}
        title="Preview"
        devices={['desktop', 'tablet', 'mobile']}
        toolbar={<button type="button">Open in new tab</button>}
        labels={{ ...labels, tablet: 'Tablet' }}
      >
        {(device) => <p data-testid="body">{device}</p>}
      </PreviewModal>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tablet' }));
    expect(screen.getByTestId('body').textContent).toBe('tablet');
    expect(screen.getByTestId('body').parentElement?.className).toContain('max-w-[768px]');
    const group = screen.getByRole('group', { name: 'Preview size' });
    expect(
      group.parentElement?.contains(screen.getByRole('button', { name: 'Open in new tab' })),
    ).toBe(true);
  });

  it('as a sheet: starts on the size asked for, with a ✕, the state and its own footer', () => {
    const onClose = vi.fn();
    render(
      <PreviewModal
        open
        layout="sheet"
        startOn="mobile"
        state="Draft v4"
        footerNote="Preview only."
        footerActions={<button type="button">Show again</button>}
        onClose={onClose}
        title="Preview"
        labels={labels}
      >
        {(device) => <p data-testid="body">{device}</p>}
      </PreviewModal>,
    );
    expect(screen.getByTestId('body').textContent).toBe('mobile');
    expect(screen.getByText('Draft v4')).toBeTruthy();
    expect(screen.getByText('Preview only.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show again' })).toBeTruthy();
    // The ✕ in the title row and the footer's Close.
    const closes = screen.getAllByRole('button', { name: 'Close' });
    expect(closes).toHaveLength(2);
    closes.forEach((button) => fireEvent.click(button));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
