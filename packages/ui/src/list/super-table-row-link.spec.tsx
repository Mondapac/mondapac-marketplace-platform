// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRowSelection } from './use-row-selection.ts';
import { SuperTable, type SuperTableRowLink } from './super-table.tsx';

afterEach(() => cleanup());

interface Row {
  readonly id: string;
  readonly name: string;
}
const ROWS: readonly Row[] = [{ id: 'a1', name: 'Tea glasses' }];

function Table({ rowLink }: { readonly rowLink: SuperTableRowLink<Row> }) {
  const selection = useRowSelection(
    ROWS.map((row) => row.id),
    10,
    'k',
  );
  return (
    <SuperTable<Row>
      caption="Things"
      rows={ROWS}
      rowId={(row) => row.id}
      rowName={(row) => row.name}
      columns={[
        { id: 'name', header: 'Name', primary: true, cell: (row) => <b>{row.name}</b> },
        { id: 'more', header: 'More', cell: () => <span>Glassware</span> },
      ]}
      selection={{
        state: selection,
        labels: { page: 'All', pageShort: 'All', row: (name) => `Select ${name}` },
      }}
      actions={{
        header: 'Actions',
        label: (name) => `Actions for ${name}`,
        items: () => [{ id: 'x', label: 'Do', onSelect: () => undefined }],
      }}
      rowLink={rowLink}
    />
  );
}

describe('SuperTable rowLink', () => {
  it('makes the name a real link to the row page', () => {
    render(<Table rowLink={{ href: (row) => `/things/${row.id}` }} />);
    const link = screen.getByRole('link', { name: 'Tea glasses' });
    expect(link.getAttribute('href')).toBe('/things/a1');
  });

  it('opens a new tab on Ctrl+click of the row space and does nothing for the select box', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<Table rowLink={{ href: (row) => `/things/${row.id}` }} />);
    fireEvent.click(screen.getByText('Glassware'), { ctrlKey: true });
    expect(open).toHaveBeenCalledWith('/things/a1', '_blank', 'noopener');
    open.mockClear();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Tea glasses' }), {
      ctrlKey: true,
    });
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('opens a new tab on Shift+click and on middle click of the row space, not on a text selection', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<Table rowLink={{ href: (row) => `/things/${row.id}` }} />);
    fireEvent.click(screen.getByText('Glassware'), { shiftKey: true });
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent(
      screen.getByText('Glassware'),
      new MouseEvent('auxclick', { bubbles: true, button: 1 }),
    );
    expect(open).toHaveBeenCalledTimes(2);
    const selection = vi
      .spyOn(window, 'getSelection')
      .mockReturnValue({ toString: () => 'Glass' } as Selection);
    fireEvent.click(screen.getByText('Glassware'), { ctrlKey: true });
    expect(open).toHaveBeenCalledTimes(2);
    selection.mockRestore();
    open.mockRestore();
  });

  it('follows the name link on a plain click of the row space', () => {
    render(<Table rowLink={{ href: (row) => `/things/${row.id}` }} />);
    const link = screen.getByRole('link', { name: 'Tea glasses' });
    const click = vi.fn((event: MouseEvent) => event.preventDefault());
    link.addEventListener('click', click);
    fireEvent.click(screen.getByText('Glassware'));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('keeps clicks on the Actions menu button to itself', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<Table rowLink={{ href: (row) => `/things/${row.id}` }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Tea glasses' }), {
      ctrlKey: true,
    });
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('calls open for a row that opens a dialog: a name button, and no link', () => {
    const opened = vi.fn<(row: Row) => void>();
    render(<Table rowLink={{ open: (row) => () => opened(row) }} />);
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByText('Glassware'));
    expect(opened).toHaveBeenCalledWith(ROWS[0]);
    opened.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Tea glasses' }));
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('adds no link when the row has no page', () => {
    render(<Table rowLink={{ href: () => null }} />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
