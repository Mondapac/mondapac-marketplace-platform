// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingRow, SettingSwitch } from '../settings/setting-row.tsx';
import { SwitchRow } from './switch-row.tsx';

afterEach(cleanup);

describe('SwitchRow', () => {
  it('names the switch with its label, ties help to it and shows the state in words', async () => {
    const onCheckedChange = vi.fn();
    render(
      <SwitchRow
        label="Searchable"
        help="Buyers can search it."
        checked={false}
        onCheckedChange={onCheckedChange}
      />,
    );
    const toggle = screen.getByRole('switch', { name: 'Searchable' });
    expect(toggle.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText('Off')).toBeTruthy();
    await userEvent.click(screen.getByText('Searchable'));
    expect(onCheckedChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('uses the given state words and the attention ring when changed', () => {
    render(
      <SwitchRow
        label="Monday"
        checked
        changed
        onText="Open"
        offText="Closed"
        onCheckedChange={() => undefined}
      />,
    );
    expect(screen.getByText('Open')).toBeTruthy();
    expect(screen.getByRole('switch').className).toContain('outline-attention-solid');
  });

  it('submits like a checked checkbox: a hidden input only while on', () => {
    const { container, rerender } = render(
      <SwitchRow label="Active" name="active" checked onCheckedChange={() => undefined} />,
    );
    expect(
      container.querySelector('input[type="hidden"][name="active"]')?.getAttribute('value'),
    ).toBe('on');
    rerender(
      <SwitchRow label="Active" name="active" checked={false} onCheckedChange={() => undefined} />,
    );
    expect(container.querySelector('input[type="hidden"]')).toBeNull();
  });

  it('shows a caption and does nothing when disabled', async () => {
    const onCheckedChange = vi.fn();
    render(
      <SwitchRow
        label="Active"
        caption="Saves at once"
        disabled
        checked
        onCheckedChange={onCheckedChange}
      />,
    );
    expect(screen.getByText('Saves at once')).toBeTruthy();
    await userEvent.click(screen.getByRole('switch'));
    expect(onCheckedChange).not.toHaveBeenCalled();
  });
});

describe('SettingSwitch', () => {
  it('takes its id, help, changed ring and disabled state from the row', () => {
    render(
      <SettingRow label="Assistant on" help="Buyers see it." changed disabled>
        <SettingSwitch checked onCheckedChange={() => undefined} />
      </SettingRow>,
    );
    const toggle = screen.getByRole('switch', { name: 'Assistant on' });
    expect(toggle.hasAttribute('disabled')).toBe(true);
    expect(toggle.className).toContain('outline-attention-solid');
    expect(toggle.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText('On')).toBeTruthy();
  });
});
