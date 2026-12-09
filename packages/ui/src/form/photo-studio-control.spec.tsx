// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhotoStudioControl, type PhotoStudioControlProps } from './photo-studio-control.tsx';

afterEach(cleanup);

const labels: PhotoStudioControlProps['labels'] = {
  processing: 'Studio version in progress',
  studio: 'Studio version shown',
  originalUsed: 'Original shown',
  unavailable: 'Studio version unavailable',
  group: 'Version the shop shows',
  original: 'Original',
  studioVersion: 'Studio version',
  flags: { small: 'Small photo', blurry: 'Blurry' },
};
const base: PhotoStudioControlProps = {
  state: 'studio',
  choice: 'studio',
  flags: [],
  originalSrc: '/o.jpg',
  studioSrc: '/s.jpg',
  labels,
  onChoose: () => undefined,
};

describe('PhotoStudioControl', () => {
  it('renders nothing when the studio never ran for the photo', () => {
    const { container } = render(<PhotoStudioControl {...base} state="none" />);
    expect(container.innerHTML).toBe('');
  });

  it('says what is going on in words, and offers no choice before the studio version exists', () => {
    for (const [state, text] of [
      ['processing', labels.processing],
      ['unavailable', labels.unavailable],
    ] as const) {
      render(<PhotoStudioControl {...base} state={state} />);
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryByRole('radiogroup')).toBeNull();
      cleanup();
    }
  });

  it('shows the before and after pictures with the shop version checked', () => {
    render(<PhotoStudioControl {...base} state="original-used" choice="original" />);
    expect(screen.getByText(labels.originalUsed)).toBeTruthy();
    const group = screen.getByRole('radiogroup', { name: labels.group });
    expect(group).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Original' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('radio', { name: 'Studio version' }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it('asks for the other version only, and not while busy or read-only', () => {
    const onChoose = vi.fn();
    const { rerender } = render(<PhotoStudioControl {...base} onChoose={onChoose} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Studio version' }));
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'Original' }));
    expect(onChoose).toHaveBeenCalledWith('original');
    onChoose.mockClear();
    rerender(<PhotoStudioControl {...base} onChoose={onChoose} busy />);
    fireEvent.click(screen.getByRole('radio', { name: 'Original' }));
    rerender(<PhotoStudioControl {...base} onChoose={onChoose} readOnly />);
    fireEvent.click(screen.getByRole('radio', { name: 'Original' }));
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('lists the quality warnings with their text, and an unknown one by its code', () => {
    render(<PhotoStudioControl {...base} flags={['small', 'cut-off']} />);
    expect(screen.getByText('Small photo')).toBeTruthy();
    expect(screen.getByText('cut-off')).toBeTruthy();
  });
});
