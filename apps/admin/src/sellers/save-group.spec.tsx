// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SaveGroup } from './save-group.tsx';

afterEach(cleanup);
const text = {
  now: {
    title: 'Takes effect now',
    hint: 'A switch applies as soon as you flip it; an action applies when you confirm it.',
  },
  save: { title: 'Saved with Save', hint: 'Changes here wait until you press Save.' },
};
const mount = (kind: 'now' | 'save', body: React.ReactNode) =>
  render(
    <SaveGroup kind={kind} {...text[kind]}>
      {body}
    </SaveGroup>,
  );

describe('SaveGroup', () => {
  it('names the group and says when its changes apply', () => {
    mount('now', <p>card</p>);
    expect(screen.getByRole('heading', { name: 'Takes effect now' })).toBeTruthy();
    expect(
      screen.getByText(
        'A switch applies as soon as you flip it; an action applies when you confirm it.',
      ),
    ).toBeTruthy();
  });
  it('labels the save group', () => {
    mount('save', <p>card</p>);
    expect(screen.getByRole('heading', { name: 'Saved with Save' })).toBeTruthy();
  });
  it('renders nothing when every card is hidden', () => {
    const { container } = mount('now', [null, null]);
    expect(container.innerHTML).toBe('');
  });
});
